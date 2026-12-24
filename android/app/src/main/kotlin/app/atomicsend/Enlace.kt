package app.atomicsend

import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.Log
import android.webkit.MimeTypeMap
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.URL
import java.net.URLEncoder
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

/** Un fallo que se le cuenta tal cual a quien usa la app */
open class Aviso(m: String) : Exception(m)
/** El ordenador no nos quiere: hay que volver a meter el código */
class Fuera(m: String) : Aviso(m)

/** La conexión con el ordenador. Vive con la app, no con la pantalla. Lo que contesta está en src/centro.ts. */
@SuppressLint("StaticFieldLeak")   // solo guarda el contexto de la aplicación
object Enlace {
    const val TAG = "AtomicSend"
    private const val TROZO = 256 * 1024
    private lateinit var ctx: Context
    private val ajustes by lazy { ctx.getSharedPreferences("enlace", Context.MODE_PRIVATE) }
    private val reloj = Handler(Looper.getMainLooper())

    /** Le cuenta a la interfaz lo que pasa: vista, conexion, fuera, aviso, guardados */
    @Volatile var oyente: ((String, Any?) -> Unit)? = null
    @Volatile var vista: JSONObject? = null; private set
    @Volatile var conectado = false; private set
    @Volatile private var delante = false

    // cada intento de escuchar lleva su número: si cambia, el hilo viejo se retira
    private val vuelta = AtomicInteger()
    @Volatile private var canal: HttpURLConnection? = null
    @Volatile private var escuchando = false

    private val subidas = Executors.newSingleThreadExecutor()   // de uno en uno: así no se atasca la wifi
    private val bajadas = Executors.newSingleThreadExecutor()
    private val trabajos = AtomicInteger()
    val ocupado get() = trabajos.get() > 0

    private val pedidos = ConcurrentHashMap.newKeySet<String>()   // lo que ya se ha empezado a guardar
    private val fallidos = ConcurrentHashMap.newKeySet<String>()
    val guardados = ConcurrentHashMap<String, Uri>()
    private val quitados = ConcurrentHashMap.newKeySet<String>()
    @Volatile private var bajando: Pair<String, HttpURLConnection>? = null

    fun preparar(c: Context) { ctx = c.applicationContext }

    val host get() = ajustes.getString("host", "")!!
    private val codigo get() = ajustes.getString("codigo", "")!!
    val dentro get() = codigo.isNotEmpty()
    val nombre get() = ajustes.getString("nombre", null)
        ?: Settings.Global.getString(ctx.contentResolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() } ?: Build.MODEL
    var solo: Boolean
        get() = ajustes.getBoolean("solo", true)
        set(si) { ajustes.edit().putBoolean("solo", si).apply(); if (si) guardarPendientes() }
    private val ficha: String
        get() = ajustes.getString("ficha", null) ?: ByteArray(16).also { SecureRandom().nextBytes(it) }
            .joinToString("") { "%02x".format(it) }.also { ajustes.edit().putString("ficha", it).apply() }

    // ---- http ----
    private fun abrir(host: String, ruta: String, vararg mas: Pair<String, String>): HttpURLConnection {
        val url = URL("http://$host/$ruta?t=$ficha" + mas.joinToString("") { "&${it.first}=${URLEncoder.encode(it.second, "UTF-8").replace("+", "%20")}" })
        // si la wifi no tiene internet, Android tira por los datos: hay que pedirle la red en la que está el ordenador
        val cm = ctx.getSystemService(ConnectivityManager::class.java)
        val ip = InetAddress.getByName(url.host)
        @Suppress("DEPRECATION")
        val red = cm.allNetworks.firstOrNull { r -> cm.getLinkProperties(r)?.routes?.any { !it.isDefaultRoute && it.matches(ip) } == true }
        val c = (red?.openConnection(url, java.net.Proxy.NO_PROXY) ?: url.openConnection(java.net.Proxy.NO_PROXY)) as HttpURLConnection
        c.connectTimeout = 5_000
        c.readTimeout = 40_000   // el centro da señales de vida cada 15 s
        c.useCaches = false
        c.instanceFollowRedirects = false
        return c
    }
    /** Comprueba la respuesta y saca el motivo si es un no */
    private fun mirar(c: HttpURLConnection): HttpURLConnection {
        val r = c.responseCode
        if (r == 200) return c
        val m = try { JSONObject(c.errorStream.bufferedReader().readText()).getString("error") } catch (e: Exception) { "En esa dirección no responde Atomic Send." }
        c.disconnect()
        throw if (r == 401 || r == 403) Fuera(m) else Aviso(m)
    }
    private fun mandar(host: String, ruta: String, cuerpo: String, vararg mas: Pair<String, String>) {
        val c = abrir(host, ruta, *mas)
        try {
            val b = cuerpo.toByteArray()
            c.requestMethod = "POST"
            c.doOutput = true
            c.setFixedLengthStreamingMode(b.size)
            c.outputStream.use { it.write(b) }
            mirar(c).inputStream.use { it.readBytes() }
        } finally { c.disconnect() }
    }
    private fun presentarse(host: String, codigo: String) =
        mandar(host, "entrar", JSONObject().put("codigo", codigo).put("ficha", ficha).put("nombre", nombre).toString())

    // ---- conexión ----
    /** Acepta lo que lleva el QR, http://192.168.1.5:8770/#CODIGO, o la dirección a mano con el código aparte */
    fun entrar(direccion: String, aMano: String) {
        val m = Regex("""^\s*(?:http://)?(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?/?(?:#([A-Za-z0-9-]+))?\s*$""").find(direccion)
            ?: throw Aviso("Dirección no válida. Debe tener el formato 192.168.1.5:8770, como se muestra en el ordenador.")
        val (ip, puerto, delQr) = m.destructured
        val h = "$ip:${puerto.ifEmpty { "8770" }}"
        val c = delQr.ifEmpty { aMano }.uppercase().filter { it.isLetterOrDigit() }
        if (c.isEmpty()) throw Aviso("Introduce el código que muestra el ordenador.")
        try { presentarse(h, c) } catch (e: IOException) {
            Log.i(TAG, "entrar", e)
            throw Aviso("No se puede conectar con el ordenador. Comprueba que Atomic Send está abierto y que ambos dispositivos usan la misma red wifi.")
        }
        if (h != host) { vista = null; pedidos.clear() }
        ajustes.edit().putString("host", h).putString("codigo", c).apply()
        escuchar()
    }
    fun salir() { olvidar(); oyente?.invoke("fuera", "") }
    private fun olvidar() {
        ajustes.edit().remove("codigo").apply()
        callar()
        vista = null
    }

    fun alFrente() {
        delante = true
        reloj.removeCallbacksAndMessages(null)
        if (dentro && !escuchando) escuchar()
    }
    /** Al salir se cuelga, para que el ordenador no crea que seguimos. El margen es por si solo has ido a elegir una foto */
    fun alFondo() { delante = false; colgarLuego() }
    private fun colgarLuego() { reloj.removeCallbacksAndMessages(null); reloj.postDelayed({ if (!delante && !ocupado) callar() }, 20_000) }

    private fun callar() {
        vuelta.incrementAndGet()
        escuchando = false
        conectado = false
        val c = canal
        canal = null
        if (c != null) thread { c.disconnect() }
    }
    private fun escuchar() {
        callar()
        escuchando = true
        val mia = vuelta.get()
        thread(name = "centro") {
            while (vuelta.get() == mia) {
                try { atender(mia) } catch (e: Fuera) {
                    if (vuelta.get() == mia) { olvidar(); oyente?.invoke("fuera", e.message) }
                    return@thread
                } catch (e: Exception) { if (vuelta.get() == mia) Log.i(TAG, "se ha cortado: $e") }
                if (vuelta.get() != mia) return@thread
                conectado = false
                oyente?.invoke("conexion", false)
                Thread.sleep(2000)
            }
        }
    }
    private fun atender(mia: Int) {
        val h = host
        presentarse(h, codigo)   // si el ordenador se ha reiniciado, ya no nos conoce
        val c = abrir(h, "eventos")
        try {
            mirar(c)
            if (vuelta.get() != mia) return
            canal = c
            conectado = true
            pedidos.removeAll(fallidos)   // lo que se quedó a medias se vuelve a intentar
            fallidos.clear()
            oyente?.invoke("conexion", true)
            c.inputStream.bufferedReader().use { r ->
                var tipo = ""
                while (vuelta.get() == mia) {
                    val l = r.readLine() ?: break
                    when {
                        l.startsWith("event: ") -> tipo = l.substring(7)
                        l.startsWith("data: ") -> {
                            if (tipo == "fuera") throw Fuera("El código de acceso ha cambiado. Consulta el nuevo en el ordenador.")
                            vista = JSONObject(l.substring(6))
                            oyente?.invoke("vista", vista)
                            if (solo) guardarPendientes()
                        }
                        l.isEmpty() -> tipo = ""
                    }
                }
            }
        } finally { c.disconnect() }
    }

    fun llamarse(n: String) {
        ajustes.edit().putString("nombre", n.trim().take(24)).apply()
        mandar(host, "nombre", "", "nombre" to n)
    }
    fun quitar(id: String) {
        quitados += id
        bajando?.takeIf { it.first == id }?.second?.disconnect()
        mandar(host, "quitar/$id", "")
    }
    /** Para la miniatura */
    fun foto(id: String): InputStream = mirar(abrir(host, "archivo/$id", "ver" to "")).inputStream

    // ---- trabajos: con uno en marcha, un servicio mantiene viva la app ----
    private fun trabajar(en: java.util.concurrent.Executor, hacer: () -> Unit) {
        if (trabajos.incrementAndGet() == 1) try { ctx.startForegroundService(Intent(ctx, Servicio::class.java)) } catch (e: IllegalStateException) { Log.w(TAG, e) }
        en.execute {
            try { hacer() } catch (e: Throwable) { Log.e(TAG, "trabajo", e) } finally {
                if (trabajos.decrementAndGet() == 0) reloj.post { if (!ocupado) descansar() }
            }
        }
    }
    private fun descansar() {
        // si aún no había llegado a arrancar, se para él solo
        if (Servicio.enMarcha) ctx.stopService(Intent(ctx, Servicio::class.java))
        if (!delante) {
            ctx.getSystemService(NotificationManager::class.java).notify(2, Servicio.aviso(ctx, "Transferencia completada", false))
            colgarLuego()
        }
    }
    private fun motivo(e: Throwable) = when {
        e is Aviso -> e.message!!
        e is SecurityException -> "permiso de lectura caducado. Selecciónalo de nuevo."
        "ENOSPC" in e.toString() -> "no hay espacio suficiente en el dispositivo."
        else -> "transferencia interrumpida."
    }

    // ---- mandar ----
    fun datos(uri: Uri): Pair<String, Long> {
        var n = uri.lastPathSegment?.substringAfterLast('/') ?: "archivo"
        var b = -1L
        try {
            ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
                if (it.moveToFirst()) { it.getString(0)?.let { x -> n = x }; if (!it.isNull(1)) b = it.getLong(1) }
            }
        } catch (e: Exception) { Log.w(TAG, "sin datos de $uri", e) }
        return n to b
    }
    fun subir(uri: Uri, para: List<String>) = trabajar(subidas) {
        val (n, _) = datos(uri)
        var copia: File? = null
        try {
            // el tamaño que dice la otra app no siempre es verdad: vale el del propio archivo, y si no tiene, se copia antes
            var bytes = ctx.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: -1
            if (bytes < 0) {
                copia = File.createTempFile("subir", null, ctx.cacheDir)
                leer(uri).use { de -> copia!!.outputStream().use { de.copyTo(it, TROZO) } }
                bytes = copia!!.length()
            }
            val c = abrir(host, "subir", "nombre" to n, "para" to para.joinToString(","))
            try {
                c.requestMethod = "POST"
                c.doOutput = true
                c.readTimeout = 0   // al acabar, el ordenador puede tardar en moverlo de disco
                c.setFixedLengthStreamingMode(bytes)
                c.outputStream.use { a -> (copia?.inputStream() ?: leer(uri)).use { it.copyTo(a, TROZO) } }
                mirar(c).inputStream.use { it.readBytes() }
            } finally { c.disconnect() }
        } catch (e: Exception) {
            Log.w(TAG, "subir", e)
            if (!cancelada(n)) oyente?.invoke("aviso", "$n: ${motivo(e)}")
        } finally { copia?.delete() }
    }
    private fun leer(uri: Uri) = ctx.contentResolver.openInputStream(uri) ?: throw Aviso("no se puede leer.")
    /** Al darle a Cancelar, el corte no es un fallo que contar */
    private fun cancelada(nombre: String): Boolean {
        val e = vista?.optJSONArray("envios") ?: return false
        return (0 until e.length()).map { e.getJSONObject(it) }.any { it.getBoolean("mio") && it.getString("nombre") == nombre && it.getString("id") in quitados }
    }

    // ---- guardar ----
    private fun guardarPendientes() {
        val e = vista?.optJSONArray("envios") ?: return
        for (i in e.length() - 1 downTo 0) {   // vienen de nuevo a viejo
            val x = e.getJSONObject(i)
            if (!x.getBoolean("mio") && x.getJSONArray("entregas").getJSONObject(0).getString("estado") == "esperando") guardar(x.getString("id"))
        }
    }
    fun guardar(id: String, otraVez: Boolean = false) {
        if (!pedidos.add(id) && !otraVez) return
        val e = vista?.optJSONArray("envios") ?: return
        val x = (0 until e.length()).map { e.getJSONObject(it) }.firstOrNull { it.getString("id") == id } ?: return
        val n = x.getString("nombre")
        trabajar(bajadas) {
            if (id in quitados) return@trabajar
            try {
                val c = abrir(host, "archivo/$id")
                bajando = id to c
                try {
                    mirar(c)
                    val total = c.getHeaderField("Content-Length")?.toLong() ?: -1
                    guardados[id] = crear(n) { a ->
                        val van = c.inputStream.use { it.copyTo(a, TROZO) }
                        if (total >= 0 && van != total) throw IOException("faltan bytes")
                    }
                    oyente?.invoke("guardados", ids())
                } finally { c.disconnect(); bajando = null }
            } catch (f: Exception) {
                Log.w(TAG, "guardar", f)
                fallidos += id
                if (id !in quitados) oyente?.invoke("aviso", "$n: ${motivo(f)}")
            }
        }
    }
    fun ids() = JSONArray(guardados.keys.toList())
    fun tipo(nombre: String) = MimeTypeMap.getSingleton().getMimeTypeFromExtension(nombre.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"

    /** Fotos y vídeos a la galería; lo demás a Descargas. A medias no se ve, y Android pone (1), (2)… si ya existe */
    private fun crear(nombre: String, llenar: (OutputStream) -> Unit): Uri {
        val t = tipo(nombre)
        val cr = ctx.contentResolver
        fun hueco(coleccion: Uri, carpeta: String, t: String) = cr.insert(coleccion, ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, nombre)
            put(MediaStore.MediaColumns.MIME_TYPE, t)
            put(MediaStore.MediaColumns.RELATIVE_PATH, "$carpeta/Atomic Send")
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        })
        val v = MediaStore.VOLUME_EXTERNAL_PRIMARY
        val uri = try {
            when {
                t.startsWith("image/") -> hueco(MediaStore.Images.Media.getContentUri(v), Environment.DIRECTORY_PICTURES, t)
                t.startsWith("video/") -> hueco(MediaStore.Video.Media.getContentUri(v), Environment.DIRECTORY_MOVIES, t)
                else -> null
            }
        } catch (e: IllegalArgumentException) { null }   // un tipo de imagen que la galería no conoce
            ?: hueco(MediaStore.Downloads.getContentUri(v), Environment.DIRECTORY_DOWNLOADS, t) ?: throw Aviso("no se ha podido guardar.")
        try {
            cr.openOutputStream(uri)!!.use(llenar)
            cr.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
            return uri
        } catch (e: Exception) {
            try { cr.delete(uri, null, null) } catch (_: Exception) { }
            throw e
        }
    }
}
