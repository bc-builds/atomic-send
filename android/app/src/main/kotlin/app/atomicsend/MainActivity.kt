package app.atomicsend

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import com.google.zxing.integration.android.IntentIntegrator
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.IOException
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private lateinit var web: WebView
    private val hilos = Executors.newCachedThreadPool()
    private val pendientes = ArrayList<Uri>()   // elegidos o compartidos, a la espera de que la interfaz diga a quién
    private val oyente = { que: String, datos: Any? -> avisar(que, datos) }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(estado: Bundle?) {
        super.onCreate(estado)
        Enlace.preparar(this)
        if (estado == null) recoger(intent)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        web = WebView(this).apply {
            setBackgroundColor(0xFF000000.toInt())
            settings.javaScriptEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.blockNetworkLoads = true
            settings.textZoom = 100
            webViewClient = Cliente()
            addJavascriptInterface(Puente(), "Nativo")
            loadUrl("$ORIGEN/")
        }
        setContentView(web)
        Enlace.oyente = oyente
        if (estado == null && Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
    }

    override fun onStart() {
        super.onStart()
        getSystemService(NotificationManager::class.java).cancel(2)
        Enlace.alFrente()
    }

    override fun onStop() {
        Enlace.alFondo()
        super.onStop()
    }

    override fun onNewIntent(i: Intent) {
        super.onNewIntent(i)
        recoger(i)
        avisar("pendientes", lista())
    }

    private fun recoger(i: Intent?) {
        @Suppress("DEPRECATION")
        val uris = when (i?.action) {
            Intent.ACTION_SEND -> listOfNotNull(i.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
            Intent.ACTION_SEND_MULTIPLE -> i.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            else -> return
        }
        apuntar(uris)
        if (uris.isEmpty()) Toast.makeText(this, "El contenido compartido no es un archivo", Toast.LENGTH_LONG).show()
    }
    /** Otra app no puede hacernos mandar nuestros propios ajustes: solo vale lo que ella comparte */
    private fun apuntar(uris: List<Uri>) = synchronized(pendientes) {
        pendientes += uris.filter { it.scheme == "content" && it.authority?.endsWith(packageName) == false }
    }
    private fun lista() = JSONArray().apply {
        synchronized(pendientes) { pendientes.toList() }.forEach { val (n, b) = Enlace.datos(it); put(JSONObject().put("nombre", n).put("bytes", b)) }
    }

    @Deprecated("Basta con mandar la app al fondo; los archivos siguen pasando")
    override fun onBackPressed() {
        moveTaskToBack(true)
    }

    override fun onDestroy() {
        if (Enlace.oyente === oyente) Enlace.oyente = null
        hilos.shutdown()
        web.destroy()
        super.onDestroy()
    }

    /** Sirve la interfaz desde el APK, y las miniaturas desde el ordenador. No deja navegar a ningún otro sitio. */
    private inner class Cliente : WebViewClient() {
        override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = true

        override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? {
            val nada = WebResourceResponse("text/plain", "utf-8", 404, "No existe", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            if (r.url.scheme != "https" || r.url.host != ORIGEN.substringAfter("//")) return nada
            val ruta = r.url.path.orEmpty()
            return try {
                if (ruta.startsWith("/foto/")) return WebResourceResponse("image/*", null, Enlace.foto(ruta.substringAfterLast('/')))
                val archivo = if (ruta == "/") "index.html" else ruta.removePrefix("/")
                val tipo = when (archivo.substringAfterLast('.')) {
                    "html" -> "text/html"
                    "css" -> "text/css"
                    "js" -> "text/javascript"
                    "svg" -> "image/svg+xml"
                    "ttf" -> "font/ttf"
                    else -> "application/octet-stream"
                }
                WebResourceResponse(tipo, if (tipo.startsWith("text")) "utf-8" else null, assets.open(archivo))
            } catch (e: IOException) { nada } catch (e: Aviso) { nada }
        }

        override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean {
            recreate()
            return true
        }
    }

    private fun avisar(que: String, datos: Any?) = aLaInterfaz("window.recibir && recibir(${JSONObject.quote(que)}, ${if (datos is String) JSONObject.quote(datos) else datos})")
    private fun aLaInterfaz(js: String) = runOnUiThread { if (!isDestroyed) web.evaluateJavascript(js, null) }
    private fun responder(n: Int, hacer: () -> Any?) = hilos.execute {
        val r = JSONObject()
        try {
            r.put("datos", hacer() ?: JSONObject.NULL)
        } catch (e: Exception) {
            if (e !is Aviso) Log.e(Enlace.TAG, "petición $n", e)
            r.put("error", (e as? Aviso)?.message ?: if (e is IOException) "No se puede conectar con el ordenador. Comprueba que Atomic Send está abierto." else "Se ha producido un error.")
        }
        aLaInterfaz("responder($n, $r)")
    }

    private inner class Puente {
        @JavascriptInterface
        fun pedir(n: Int, que: String, datos: String) {
            val d = JSONObject(datos)
            responder(n) {
                when (que) {
                    "estado" -> JSONObject().put("version", BuildConfig.VERSION_NAME).put("player", packageManager.getLaunchIntentForPackage(PLAYER) != null).put("host", Enlace.host).put("dentro", Enlace.dentro).put("conectado", Enlace.conectado).put("solo", Enlace.solo)
                        .put("nombre", Enlace.nombre).put("vista", Enlace.vista ?: JSONObject.NULL).put("guardados", Enlace.ids()).put("pendientes", lista())
                    "entrar" -> { Enlace.entrar(d.getString("direccion"), d.getString("codigo")); null }
                    "novedad" -> Novedad.buscar()
                    "descargar" -> { runOnUiThread(::descargar); null }
                    "salir" -> { Enlace.salir(); null }
                    "escanear" -> { runOnUiThread(::escanear); null }
                    "elegir" -> { runOnUiThread(::elegir); null }
                    "solo" -> { Enlace.solo = d.getBoolean("si"); null }
                    "llamarse" -> { Enlace.llamarse(d.getString("nombre")); null }
                    "quitar" -> { Enlace.quitar(d.getString("id")); null }
                    "guardar" -> { Enlace.guardar(d.getString("id"), true); null }
                    "abrir" -> { ver(d.getString("id")); null }
                    "enPlayer" -> { ver(d.getString("id"), PLAYER); null }
                    "mandar" -> {
                        val para = d.getJSONArray("para").let { p -> (0 until p.length()).map(p::getString) }
                        synchronized(pendientes) { pendientes.toList().also { pendientes.clear() } }.forEach { Enlace.subir(it, para) }
                        null
                    }
                    "descartar" -> { synchronized(pendientes) { pendientes.clear() }; null }
                    else -> throw Aviso("No permitido")
                }
            }
        }
    }

    /** Abre en el navegador la descarga de la versión nueva. */
    private fun descargar() {
        try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(Novedad.url ?: return))) } catch (e: ActivityNotFoundException) { avisar("aviso", "No hay ningún navegador instalado.") }
    }
    private fun escanear() {
        try {
            IntentIntegrator(this).setCaptureActivity(EscanerActivity::class.java).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
                .setPrompt("Enfoca el código QR del ordenador").setBeepEnabled(false).setOrientationLocked(false).setRequestCode(ESCANEAR).initiateScan()
        } catch (e: ActivityNotFoundException) { avisar("aviso", "No se puede usar la cámara. Introduce la dirección y el código.") }
    }
    private fun elegir() {
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true), ELEGIR)
        } catch (e: ActivityNotFoundException) { avisar("aviso", "Este dispositivo no tiene selector de archivos.") }
    }

    @Deprecated("Suficiente para una sola pantalla")
    override fun onActivityResult(peticion: Int, resultado: Int, datos: Intent?) {
        if (peticion == ESCANEAR) {
            IntentIntegrator.parseActivityResult(resultado, datos)?.contents?.let { avisar("qr", it) }
        } else if (peticion == ELEGIR && resultado == RESULT_OK) {
            val varios = datos?.clipData
            apuntar(if (varios != null) (0 until varios.itemCount).map { varios.getItemAt(it).uri } else listOfNotNull(datos?.data))
            hilos.execute { avisar("elegidos", lista()) }
        }
    }

    private fun ver(id: String, con: String? = null) {
        val uri = Enlace.guardados[id] ?: throw Aviso("El archivo ya no está disponible.")
        try {
            startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, contentResolver.getType(uri) ?: "*/*").setPackage(con).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        } catch (e: ActivityNotFoundException) {
            throw Aviso("No hay ninguna aplicación que pueda abrir este archivo.")
        }
    }

    companion object {
        private const val PLAYER = "app.atomicplayer"
        private const val ELEGIR = 2
        private const val ESCANEAR = 3
        private const val ORIGEN = "https://atomicsend.invalid"
    }
}
