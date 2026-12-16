package dev.example.remotesupport

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {
    private lateinit var code: EditText
    private lateinit var server: EditText
    private lateinit var status: TextView
    private val capture = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode != Activity.RESULT_OK || result.data == null) { status.text = "Screen sharing was not approved"; return@registerForActivityResult }
        val intent = Intent(this, ScreenShareService::class.java).apply {
            action = ScreenShareService.ACTION_START
            putExtra(ScreenShareService.EXTRA_RESULT_CODE, result.resultCode)
            putExtra(ScreenShareService.EXTRA_RESULT_DATA, result.data)
            putExtra(ScreenShareService.EXTRA_CODE, code.text.toString().trim().uppercase())
            putExtra(ScreenShareService.EXTRA_SERVER, server.text.toString().trim())
        }
        ContextCompat.startForegroundService(this, intent)
        status.text = "Sharing is active. Use Stop at any time."
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState); setContentView(R.layout.activity_main)
        code = findViewById(R.id.code); server = findViewById(R.id.server); status = findViewById(R.id.status)
        intent.data?.getQueryParameter("code")?.let { code.setText(it) }
        server.setText(getPreferences(MODE_PRIVATE).getString("server", "http://10.0.2.2:3000"))
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 10)
        findViewById<Button>(R.id.controlPermission).setOnClickListener {
            AlertDialog.Builder(this).setTitle("Optional remote control")
                .setMessage("This lets the connected human operator send taps, swipes, Back, Home and Recent Apps during a visible session. You can disable it in Accessibility settings at any time.")
                .setNegativeButton("Cancel", null).setPositiveButton("Review settings") { _, _ -> startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }.show()
        }
        findViewById<Button>(R.id.start).setOnClickListener { startCapture() }
        findViewById<Button>(R.id.stop).setOnClickListener {
            startService(Intent(this, ScreenShareService::class.java).setAction(ScreenShareService.ACTION_STOP)); status.text = "Not sharing"
        }
    }

    private fun startCapture() {
        val value = code.text.toString().trim().uppercase(); val base = server.text.toString().trim().trimEnd('/')
        if (!value.matches(Regex("[A-F0-9]{8}"))) { code.error = "Enter a valid 8-character code"; return }
        if (!(base.startsWith("https://") || base.startsWith("http://"))) { server.error = "Enter an http(s) URL"; return }
        getPreferences(MODE_PRIVATE).edit().putString("server", base).apply()
        val manager = getSystemService(MediaProjectionManager::class.java)
        capture.launch(manager.createScreenCaptureIntent())
    }
}
