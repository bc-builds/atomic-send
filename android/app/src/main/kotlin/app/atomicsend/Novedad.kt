package app.atomicsend

import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Mira en GitHub si hay una versión más nueva. Es lo único para lo que la app sale de tu wifi. */
object Novedad {
    private const val DESCARGAS = "https://github.com/${BuildConfig.REPOSITORIO}/releases/download/"
    @Volatile var url: String? = null; private set

    fun buscar(): JSONObject? {
        val c = URL("${BuildConfig.API}/repos/${BuildConfig.REPOSITORIO}/releases/latest").openConnection() as HttpURLConnection
        return try {
            c.connectTimeout = 10_000
            c.readTimeout = 10_000
            c.setRequestProperty("Accept", "application/vnd.github+json")
            when (c.responseCode) {
                200 -> elegir(JSONObject(c.inputStream.bufferedReader().readText()))
                404 -> throw Aviso("No hay ninguna versión publicada.")   // también si el repositorio es privado
                else -> throw Aviso("No se ha podido comprobar. Inténtalo más tarde.")
            }
        } catch (e: IOException) {
            throw Aviso("No se ha podido comprobar. Revisa la conexión a internet.")
        } catch (e: JSONException) {
            throw Aviso("No se ha podido comprobar. Inténtalo más tarde.")   // la wifi de un hotel contesta con su propia página
        } finally {
            c.disconnect()
        }
    }

    private fun elegir(ultima: JSONObject): JSONObject? {
        val version = ultima.getString("tag_name").removePrefix("v")
        if (!esMasNueva(version, BuildConfig.VERSION_NAME)) return null
        val adjuntos = ultima.getJSONArray("assets")
        val apk = (0 until adjuntos.length()).map { adjuntos.getJSONObject(it) }
            .firstOrNull { it.getString("name").endsWith(".apk") } ?: return null
        url = apk.getString("browser_download_url").takeIf { it.startsWith(DESCARGAS) } ?: return null
        return JSONObject().put("version", version)
    }

    private fun esMasNueva(a: String, b: String): Boolean {
        fun n(v: String) = v.split('.').map { it.toIntOrNull() ?: 0 }
        val x = n(a)
        val y = n(b)
        for (i in 0 until maxOf(x.size, y.size)) {
            val d = x.getOrElse(i) { 0 } - y.getOrElse(i) { 0 }
            if (d != 0) return d > 0
        }
        return false
    }
}
