package digital.markmix.mxandroid

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.Base64
import android.view.View
import android.view.autofill.AutofillManager
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class IndexEntry {
    var id: String = ""
    var title: String = ""
    var user: String = ""
    var pass: String = ""
    var hosts: List<String> = emptyList()
    var apps: List<String> = emptyList()
}

@InvokeArg
class IndexArgs { var entries: List<IndexEntry> = emptyList() }

@InvokeArg
class UriArgs { var uri: String = "" }

@InvokeArg
class OpenArgs { var persist: Boolean = true }

@InvokeArg
class WriteArgs {
    var uri: String = ""
    var data: String = ""
}

@InvokeArg
class CreateArgs {
    var name: String = "vault.kdbx"
    var data: String = ""
    var mime: String = "application/octet-stream"
}

/**
 * MXPass ↔ Android. Files go through the Storage Access Framework (only the files the user picks,
 * read and written in place), logins go to the autofill service in memory while unlocked, and
 * PIN unlock happens in the app itself. No network, no storage permissions.
 */
@TauriPlugin
class MxAndroidPlugin(private val activity: Activity) : Plugin(activity) {
    private var pendingCreate: CreateArgs? = null
    private var pendingPersist = true

    override fun load(webView: WebView) {
        forgetOldFingerprintData()
        // Keep the app clear of the status bar, notch, navigation bar and on-screen keyboard.
        val target = (webView.parent as? View) ?: webView
        ViewCompat.setOnApplyWindowInsetsListener(target) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(target)
    }

    private fun io(invoke: Invoke, work: () -> Unit) {
        Thread {
            try { work() } catch (e: SecurityException) {
                invoke.reject("MXPass no longer has access to this file. Open it again from your files.", "NoAccess")
            } catch (e: Exception) {
                invoke.reject(e.message ?: e.toString())
            }
        }.start()
    }

    // ---------- status / autofill ----------

    @Command
    fun status(invoke: Invoke) {
        val r = JSObject()
        r.put("sdk", Build.VERSION.SDK_INT)
        r.put("autofillSupported", Build.VERSION.SDK_INT >= 26)
        var enabled = false
        if (Build.VERSION.SDK_INT >= 26) {
            enabled = runCatching { activity.getSystemService(AutofillManager::class.java)?.hasEnabledAutofillServices() == true }.getOrDefault(false)
        }
        r.put("autofillEnabled", enabled)
        invoke.resolve(r)
    }

    @Command
    fun openAutofillSettings(invoke: Invoke) {
        if (Build.VERSION.SDK_INT < 26) return invoke.reject("Autofill needs Android 8 or newer.")
        val i = Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE).setData(Uri.parse("package:" + activity.packageName))
        try { activity.startActivity(i) } catch (_: Exception) { activity.startActivity(Intent(Settings.ACTION_SETTINGS)) }
        invoke.resolve()
    }

    @Command
    fun setIndex(invoke: Invoke) {
        val args = invoke.parseArgs(IndexArgs::class.java)
        AutofillIndex.set(args.entries.map { Login(it.id, it.title, it.user, it.pass, it.hosts, it.apps) })
        invoke.resolve()
    }

    @Command
    fun clearIndex(invoke: Invoke) {
        AutofillIndex.clear()
        invoke.resolve()
    }

    @Command
    fun forgetApps(invoke: Invoke) {
        Remembered.clear(activity)
        invoke.resolve()
    }

    // ---------- files (Storage Access Framework) ----------

    private fun info(uri: Uri): Pair<String, Long?> {
        var name = uri.lastPathSegment?.substringAfterLast('/') ?: "vault.kdbx"
        var modified: Long? = null
        runCatching {
            activity.contentResolver.query(uri, null, null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (n >= 0 && !c.isNull(n)) name = c.getString(n)
                    val m = c.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
                    if (m >= 0 && !c.isNull(m)) modified = c.getLong(m).takeIf { it > 0 }
                }
            }
        }
        return name to modified
    }

    private fun persist(uri: Uri) {
        val rw = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        try { activity.contentResolver.takePersistableUriPermission(uri, rw) } catch (_: Exception) {
            runCatching { activity.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        }
    }

    private fun readBytes(uri: Uri): ByteArray =
        activity.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: throw Exception("Couldn't read the file.")

    private fun writeBytes(uri: Uri, data: ByteArray) {
        // "wt" truncates; some providers only know "w" (and then truncate on their own).
        val out = try { activity.contentResolver.openOutputStream(uri, "wt") } catch (_: Exception) { null }
            ?: activity.contentResolver.openOutputStream(uri, "w") ?: throw Exception("Couldn't write the file.")
        out.use { it.write(data); it.flush() }
    }

    private fun fileResult(uri: Uri, withData: Boolean): JSObject {
        val (name, modified) = info(uri)
        val r = JSObject()
        r.put("uri", uri.toString())
        r.put("name", name)
        if (modified != null) r.put("mtime", modified)
        if (withData) r.put("data", Base64.encodeToString(readBytes(uri), Base64.NO_WRAP))
        return r
    }

    @Command
    fun openDocument(invoke: Invoke) {
        pendingPersist = runCatching { invoke.parseArgs(OpenArgs::class.java).persist }.getOrDefault(true)
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        startActivityForResult(invoke, i, "onOpened")
    }

    @ActivityCallback
    fun onOpened(invoke: Invoke, result: ActivityResult) {
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) return invoke.resolve(JSObject().put("cancelled", true))
        val keepAccess = pendingPersist
        io(invoke) {
            if (keepAccess) persist(uri)
            invoke.resolve(fileResult(uri, true))
        }
    }

    @Command
    fun createDocument(invoke: Invoke) {
        val args = invoke.parseArgs(CreateArgs::class.java)
        pendingCreate = args
        val i = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(args.mime.ifBlank { "application/octet-stream" }).putExtra(Intent.EXTRA_TITLE, args.name)
        startActivityForResult(invoke, i, "onCreated")
    }

    @ActivityCallback
    fun onCreated(invoke: Invoke, result: ActivityResult) {
        val args = pendingCreate
        pendingCreate = null
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null || args == null) return invoke.resolve(JSObject().put("cancelled", true))
        io(invoke) {
            persist(uri)
            writeBytes(uri, Base64.decode(args.data, Base64.NO_WRAP))
            invoke.resolve(fileResult(uri, false))
        }
    }

    @Command
    fun readDocument(invoke: Invoke) {
        val uri = Uri.parse(invoke.parseArgs(UriArgs::class.java).uri)
        io(invoke) { invoke.resolve(fileResult(uri, true)) }
    }

    @Command
    fun writeDocument(invoke: Invoke) {
        val args = invoke.parseArgs(WriteArgs::class.java)
        val uri = Uri.parse(args.uri)
        io(invoke) {
            writeBytes(uri, Base64.decode(args.data, Base64.NO_WRAP))
            invoke.resolve(fileResult(uri, false))
        }
    }

    @Command
    fun statDocument(invoke: Invoke) {
        val uri = Uri.parse(invoke.parseArgs(UriArgs::class.java).uri)
        io(invoke) { invoke.resolve(fileResult(uri, false)) }
    }

    /** Forget a recent file: give back MXPass's long-term access to it. */
    @Command
    fun releaseDocument(invoke: Invoke) {
        val uri = Uri.parse(invoke.parseArgs(UriArgs::class.java).uri)
        runCatching {
            activity.contentResolver.releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
        invoke.resolve()
    }

    // Fingerprint / face unlock was removed from MXPass: delete what an earlier version left behind
    // (the sealed master-key parts and their Android Keystore keys).
    private fun forgetOldFingerprintData() {
        runCatching {
            val prefs = activity.getSharedPreferences("mxpass.bio", android.content.Context.MODE_PRIVATE)
            val ks = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            val aliases = prefs.all.keys.toList() + ks.aliases().toList().filter { it.startsWith("mxbio_") }
            for (a in aliases.distinct()) runCatching { ks.deleteEntry(a) }
            prefs.edit().clear().apply()
        }
    }
}
