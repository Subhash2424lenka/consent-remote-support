package dev.example.remotesupport

import android.app.*
import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.*
import android.view.WindowManager
import okhttp3.*
import okio.ByteString
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class ScreenShareService : Service() {
    private val client = OkHttpClient.Builder().pingInterval(20, TimeUnit.SECONDS).build()
    private var socket: WebSocket? = null
    private var projection: MediaProjection? = null
    private var reader: ImageReader? = null
    private var display: android.hardware.display.VirtualDisplay? = null
    private val encoding = AtomicBoolean(false)
    private var width = 0; private var height = 0

    override fun onBind(intent: Intent?) = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) { stopSharing(); return START_NOT_STICKY }
        if (intent?.action != ACTION_START) return START_NOT_STICKY
        startForeground(NOTIFICATION_ID, notification())
        val resultData = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java) else @Suppress("DEPRECATION") intent.getParcelableExtra(EXTRA_RESULT_DATA)
        val code = intent.getStringExtra(EXTRA_CODE) ?: return START_NOT_STICKY
        val base = intent.getStringExtra(EXTRA_SERVER) ?: return START_NOT_STICKY
        connect(base, code)
        startProjection(intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED), resultData ?: return START_NOT_STICKY)
        return START_NOT_STICKY
    }

    private fun connect(base: String, code: String) {
        val wsBase = base.replaceFirst("https://", "wss://").replaceFirst("http://", "ws://")
        val deviceName = URLEncoder.encode("${Build.MANUFACTURER} ${Build.MODEL}", "UTF-8")
        socket = client.newWebSocket(Request.Builder().url("$wsBase/ws?role=device&code=$code&name=$deviceName").build(), object: WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) { sendDeviceInfo() }
            override fun onMessage(webSocket: WebSocket, text: String) { handleCommand(text) }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { stopSharing() }
        })
    }

    private fun startProjection(resultCode: Int, data: Intent) {
        val metrics = resources.displayMetrics; width = (metrics.widthPixels * 0.55).toInt().coerceAtLeast(360); height = (width * metrics.heightPixels / metrics.widthPixels)
        reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        projection = getSystemService(MediaProjectionManager::class.java).getMediaProjection(resultCode, data).also { p ->
            p.registerCallback(object: MediaProjection.Callback() { override fun onStop() = stopSharing() }, Handler(Looper.getMainLooper()))
            display = p.createVirtualDisplay("SupportShare", width, height, metrics.densityDpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader!!.surface, null, null)
        }
        reader?.setOnImageAvailableListener({ source -> sendLatestFrame(source) }, Handler(Looper.getMainLooper()))
        sendDeviceInfo()
    }

    private fun sendLatestFrame(source: ImageReader) {
        val image = source.acquireLatestImage() ?: return
        if (!encoding.compareAndSet(false, true)) { image.close(); return }
        val plane = image.planes[0]; val rowPadding = plane.rowStride - plane.pixelStride * width
        val padded = Bitmap.createBitmap(width + rowPadding / plane.pixelStride, height, Bitmap.Config.ARGB_8888)
        padded.copyPixelsFromBuffer(plane.buffer); image.close()
        val cropped = Bitmap.createBitmap(padded, 0, 0, width, height); padded.recycle()
        Thread {
            try { ByteArrayOutputStream().use { out -> cropped.compress(Bitmap.CompressFormat.JPEG, 55, out); socket?.send(ByteString.of(*out.toByteArray())) } }
            finally { cropped.recycle(); encoding.set(false) }
        }.start()
    }

    private fun handleCommand(raw: String) {
        val control = RemoteControlService.instance
        if (control == null) { sendEvent("CONTROL_DISABLED", "Enable Remote Support in Accessibility > Installed apps on the phone."); sendDeviceInfo(); return }
        val json = runCatching { JSONObject(raw) }.getOrNull() ?: return
        val accepted = when(json.optString("type")) {
            "tap" -> control.tap((json.optDouble("x") * resources.displayMetrics.widthPixels).toFloat(), (json.optDouble("y") * resources.displayMetrics.heightPixels).toFloat())
            "swipe" -> { val a=json.getJSONObject("from"); val b=json.getJSONObject("to"); control.swipe((a.getDouble("x")*resources.displayMetrics.widthPixels).toFloat(),(a.getDouble("y")*resources.displayMetrics.heightPixels).toFloat(),(b.getDouble("x")*resources.displayMetrics.widthPixels).toFloat(),(b.getDouble("y")*resources.displayMetrics.heightPixels).toFloat(),json.optLong("duration",350)) }
            "key" -> when(json.optString("key")) { "BACK" -> control.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK); "HOME" -> control.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME); "RECENTS" -> control.performGlobalAction(AccessibilityService.GLOBAL_ACTION_RECENTS); else -> false }
            else -> false
        }
        sendEvent(if (accepted) "CONTROL_ACCEPTED" else "CONTROL_REJECTED", if (accepted) "Control action sent to the phone." else "Android rejected the control action.")
    }

    private fun sendDeviceInfo() { socket?.send(JSONObject().put("type","deviceInfo").put("controlEnabled",RemoteControlService.instance != null).put("screenWidth",resources.displayMetrics.widthPixels).put("screenHeight",resources.displayMetrics.heightPixels).toString()) }
    private fun sendEvent(code: String, message: String) { socket?.send(JSONObject().put("type","event").put("code",code).put("message",message).toString()) }

    private fun notification(): Notification {
        val channelId="active-support"; val manager=getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(channelId,"Active support session",NotificationManager.IMPORTANCE_HIGH))
        val stop=PendingIntent.getService(this,0,Intent(this,ScreenShareService::class.java).setAction(ACTION_STOP),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return Notification.Builder(this,channelId).setSmallIcon(android.R.drawable.ic_menu_view).setContentTitle("Your screen is being shared").setContentText("Remote Support is active. Tap Stop to end it.").setOngoing(true).addAction(Notification.Action.Builder(null,"STOP SHARING",stop).build()).build()
    }

    @Synchronized private fun stopSharing() { reader?.setOnImageAvailableListener(null,null); display?.release(); display=null; reader?.close(); reader=null; val activeProjection=projection; projection=null; activeProjection?.stop(); socket?.close(1000,"User stopped sharing"); socket=null; stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() }

    companion object {
        const val ACTION_START="start"; const val ACTION_STOP="stop"; const val EXTRA_RESULT_CODE="resultCode"; const val EXTRA_RESULT_DATA="resultData"; const val EXTRA_CODE="code"; const val EXTRA_SERVER="server"; const val NOTIFICATION_ID=44
    }
}
