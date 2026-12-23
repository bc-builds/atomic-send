package app.atomicsend

import android.app.Activity
import android.app.Instrumentation
import android.content.ContentValues
import android.os.Bundle
import android.provider.MediaStore
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList

/** Prueba Enlace.kt en un Android de verdad, sin pantalla. Quien hace de ordenador es test/enlace.mjs. */
class Prueba : Instrumentation() {
    private val avisos = CopyOnWriteArrayList<String>()
    private var direccion = ""

    override fun onCreate(a: Bundle) { super.onCreate(a); direccion = a.getString("direccion")!!; start() }

    private fun paso(que: String) = sendStatus(0, Bundle().apply { putString("paso", que) })
    private fun hasta(que: String, f: () -> Boolean) {
        repeat(900) { if (f()) return paso(que); Thread.sleep(100) }
        error("No llega: $que. Avisos: $avisos")
    }
    private inline fun <reified T : Throwable> falla(f: () -> Unit) =
        try { f(); error("Tenía que fallar") } catch (e: Throwable) { if (e !is T) throw e; paso("bien rechazado: ${e.message}") }
    private fun aparatos() = Enlace.vista?.getJSONArray("aparatos")
    private fun ultimo(): JSONObject? = Enlace.vista?.getJSONArray("envios")?.optJSONObject(0)

    override fun onStart() {
        val fin = Bundle()
        try {
            Enlace.preparar(targetContext)
            Enlace.oyente = { que, d -> if (que == "fuera" || que == "aviso") avisos += "$que: $d" }
            Enlace.alFrente()
            falla<Aviso> { Enlace.entrar("hola", "ABCD2345") }
            falla<Aviso> { Enlace.entrar("10.0.2.2:1", "ABCD2345") }
            falla<Fuera> { Enlace.entrar(direccion, "MALO2345") }
            Enlace.entrar("http://$direccion/#ABCD2345", "")
            hasta("conectado") { Enlace.conectado && aparatos()?.length() == 1 }
            hasta("guardados los tres") { Enlace.guardados.size == 3 }
            check(Enlace.foto(ultimo()!!.getString("id")).use { it.readBytes() }.isNotEmpty())

            // hace de galería: un archivo del móvil que se manda al ordenador
            val cr = targetContext.contentResolver
            val uri = cr.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, ContentValues().apply { put(MediaStore.MediaColumns.DISPLAY_NAME, "de móvil.png"); put(MediaStore.MediaColumns.MIME_TYPE, "image/png") })!!
            val datos = targetContext.assets.open("icono.png").use { it.readBytes() }
            cr.openOutputStream(uri)!!.use { o -> o.write(datos); o.write(ByteArray(20_000_000) { (it * 31).toByte() }) }
            Enlace.subir(uri, listOf("pc"))
            hasta("subido") { ultimo()?.let { it.getString("nombre") == "de móvil.png" && it.getString("subida") == "lista" } == true }
            hasta("sin trabajos ni servicio") { !Enlace.ocupado && !Servicio.enMarcha }

            // sin guardar solo, y con un nombre repetido
            Enlace.solo = false
            Enlace.llamarse("Listo")   // la señal para que el ordenador mande otra nota
            hasta("llega sin guardarse") { ultimo()?.getString("nombre") == "nota.txt" }
            Thread.sleep(1500)
            check(Enlace.guardados.size == 3) { "Se ha guardado sin pedirlo" }
            Enlace.guardar(ultimo()!!.getString("id"), true)
            hasta("guardado a mano") { Enlace.guardados.size == 4 }

            // al salir cuelga y al volver entra solo
            Enlace.alFondo()
            hasta("cuelga al rato") { !Enlace.conectado }
            Enlace.alFrente()
            hasta("vuelve solo") { Enlace.conectado }
            check(avisos.isEmpty()) { avisos.toString() }
            Enlace.llamarse("Fin")   // y ahora el ordenador cambia el código
            hasta("echado") { avisos.any { it.startsWith("fuera") } && !Enlace.dentro }
            fin.putString("resultado", "TODO BIEN")
        } catch (e: Throwable) { fin.putString("resultado", "FALLO " + e.stackTraceToString().take(1500)) }
        finish(Activity.RESULT_OK, fin)
    }
}
