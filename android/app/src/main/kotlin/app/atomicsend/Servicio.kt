package app.atomicsend

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.IBinder
import android.os.PowerManager

/** Mantiene vivas la app y la wifi mientras pasan archivos, aunque cambies de app o apagues la pantalla. */
class Servicio : Service() {
    private var despierto: PowerManager.WakeLock? = null
    private var wifi: WifiManager.WifiLock? = null

    override fun onBind(i: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        despierto = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AtomicSend:pasar").apply { acquire(3 * 3600_000L) }
        @Suppress("DEPRECATION")   // el modo nuevo solo vale con la pantalla encendida
        wifi = applicationContext.getSystemService(WifiManager::class.java)
            ?.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "AtomicSend:pasar")?.apply { acquire() }
    }

    override fun onStartCommand(i: Intent?, f: Int, id: Int): Int {
        startForeground(1, aviso(this, "Transfiriendo archivos…", true), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        enMarcha = true
        // si ha acabado antes de que Android lo arrancase, se para aquí: pararlo antes de startForeground cierra la app
        if (!Enlace.ocupado) stopSelf()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        enMarcha = false
        despierto?.takeIf { it.isHeld }?.release()
        wifi?.takeIf { it.isHeld }?.release()
        super.onDestroy()
    }

    companion object {
        @Volatile var enMarcha = false; private set

        fun aviso(ctx: Context, texto: String, fijo: Boolean): Notification {
            ctx.getSystemService(NotificationManager::class.java)
                .createNotificationChannel(NotificationChannel("estado", "Archivos", NotificationManager.IMPORTANCE_LOW))
            val abrir = PendingIntent.getActivity(ctx, 0,
                Intent(ctx, MainActivity::class.java).setAction(Intent.ACTION_MAIN), PendingIntent.FLAG_IMMUTABLE)
            return Notification.Builder(ctx, "estado").setSmallIcon(R.drawable.aviso).setContentTitle(texto)
                .setContentIntent(abrir).setOngoing(fijo).setAutoCancel(!fijo).build()
        }
    }
}
