package hu.hearthost.phonetest;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/** Unpacks Java, starts a Minecraft server with it, and writes down how the phone copes. */
public class TrialService extends Service {
    static final String STOP = "stop";
    private static final int PORT = 25565;
    private static final long SAMPLE_MS = 30_000;
    // One known build, checked against its published sum.
    private static final String PAPER_URL = "https://fill-data.papermc.io/v1/objects/"
            + "2b1e11c038d4ea44d7932c3bbd00c41b120f7e5b7824dd008fdc4dd18e5e8db1/paper-1.21.11-133.jar";
    private static final String PAPER_SHA256 = "2b1e11c038d4ea44d7932c3bbd00c41b120f7e5b7824dd008fdc4dd18e5e8db1";
    private static final Pattern DONE = Pattern.compile("Done \\(([\\d.]+)s\\)!");

    /** What the screen shows; read by the activity. */
    static volatile String status = "Még nem indult el.";
    static volatile boolean running;

    private final List<String> report = Collections.synchronizedList(new ArrayList<>());
    private final List<String> tail = Collections.synchronizedList(new ArrayList<>());
    private volatile Process server;
    private volatile boolean stopping;
    private volatile boolean ready;
    private volatile String tickLine = "";
    private volatile String tpsLine = "";
    private volatile boolean tickNext;
    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;

    static File reportFile(Context context) {
        return new File(context.getFilesDir(), "report.txt");
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOP.equals(intent.getAction())) {
            stopping = true;
            say("Leállítás: a világ mentése…");
            new Thread(() -> send("stop")).start();
            if (!running) stopSelf();
            return START_NOT_STICKY;
        }
        if (running) return START_NOT_STICKY;
        running = true;
        startForeground(1, notification("Előkészítés…"));
        wake = ((PowerManager) getSystemService(POWER_SERVICE))
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "hearthost:trial");
        wake.acquire();
        WifiManager manager = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
        if (manager != null) {
            wifi = manager.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "hearthost:trial");
            wifi.acquire();
        }
        new Thread(this::trial, "trial").start();
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        Process process = server;
        if (process != null) process.destroy();
        if (wake != null && wake.isHeld()) wake.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        running = false;
        super.onDestroy();
    }

    private void trial() {
        try {
            note("Hearthost telefonos próba, 1. változat");
            note(Phone.describe(this));
            say("Java kicsomagolása…");
            File java = unpackJava();
            note("Java: " + versionOf(java));
            if (stopping) return;
            File folder = new File(getFilesDir(), "server");
            folder.mkdirs();
            File jar = new File(folder, "paper.jar");
            if (!jar.exists() || !PAPER_SHA256.equals(sha256(jar))) {
                say("A szerver letöltése (52 MB)…");
                download(jar);
            }
            // Only reached after the box about Mojang's EULA was ticked.
            write(new File(folder, "eula.txt"), "eula=true\n");
            write(new File(folder, "server.properties"), "server-port=" + PORT + "\nmax-players=5\nview-distance=6\n"
                    + "simulation-distance=4\nuse-native-transport=false\nmotd=Hearthost phone test\n");
            if (!stopping) run(java, folder, jar);
        } catch (Throwable problem) {
            note("HIBA: " + problem);
            say("Nem sikerült: " + problem.getMessage());
        } finally {
            running = false;
            stopForeground(true);
            stopSelf();
        }
    }

    private File unpackJava() throws IOException {
        String abi = Build.SUPPORTED_ABIS[0];
        File home = new File(getFilesDir(), "java");
        File done = new File(getFilesDir(), "java.ready");
        if (!done.exists()) {
            InputStream packed;
            try {
                packed = getAssets().open("java-" + abi + ".zip");
            } catch (IOException missing) {
                throw new IOException("ehhez a rendszerhez nincs Java csomagolva: " + abi);
            }
            String root = home.getCanonicalPath() + File.separator;
            try (ZipInputStream zip = new ZipInputStream(packed)) {
                byte[] buffer = new byte[1 << 16];
                for (ZipEntry entry; (entry = zip.getNextEntry()) != null; ) {
                    File file = new File(home, entry.getName());
                    if (!(file.getCanonicalPath() + File.separator).startsWith(root)) throw new IOException("hibás csomag");
                    if (entry.isDirectory()) {
                        file.mkdirs();
                        continue;
                    }
                    file.getParentFile().mkdirs();
                    try (OutputStream out = new FileOutputStream(file)) {
                        for (int n; (n = zip.read(buffer)) > 0; ) out.write(buffer, 0, n);
                    }
                    if (entry.getName().startsWith("jdk/bin/") || entry.getName().endsWith("jspawnhelper")) {
                        file.setExecutable(true);
                    }
                }
            }
            write(done, "1");
        }
        return new File(home, "jdk/bin/java");
    }

    private ProcessBuilder java(File java, String... args) {
        File home = java.getParentFile().getParentFile();
        List<String> command = new ArrayList<>();
        command.add(java.getPath());
        // The built-in places belong to another app, which is not on this phone.
        command.add("-Djava.io.tmpdir=" + getCacheDir().getPath());
        command.add("-Duser.home=" + getFilesDir().getPath());
        command.add("-Djavax.net.ssl.trustStore=" + new File(home, "lib/security/cacerts").getPath());
        Collections.addAll(command, args);
        ProcessBuilder builder = new ProcessBuilder(command).redirectErrorStream(true);
        Map<String, String> env = builder.environment();
        env.put("JAVA_HOME", home.getPath());
        env.put("LD_LIBRARY_PATH", new File(home.getParentFile(), "libs").getPath() + ":" + new File(home, "lib").getPath());
        env.put("TMPDIR", getCacheDir().getPath());
        env.put("HOME", getFilesDir().getPath());
        return builder;
    }

    private String versionOf(File java) throws Exception {
        Process process = java(java, "-version").start();
        StringBuilder said = new StringBuilder();
        try (BufferedReader lines = reader(process)) {
            for (String line; (line = lines.readLine()) != null; ) said.append(line).append(" | ");
        }
        int code = process.waitFor();
        if (code != 0) throw new IOException("a Java nem indul (" + code + "): " + said);
        return said.toString();
    }

    private void run(File java, File folder, File jar) throws Exception {
        long free = Phone.memory(this).availMem / 1048576;
        long heap = Math.max(1024, Math.min(2560, free * 6 / 10));
        note("A szervernek adott memória: " + heap + " MB");
        say("A szerver indul, a világ készül. Ez az első alkalommal több perc is lehet.");
        long started = SystemClock.elapsedRealtime();
        server = java(java, "-Xms512M", "-Xmx" + heap + "M", "-XX:+UseG1GC", "-Dfile.encoding=UTF-8",
                "-Dstdout.encoding=UTF-8", "-Dterminal.jline=false", "-Dterminal.ansi=false",
                "-jar", jar.getPath(), "nogui").directory(folder).start();
        Thread sampler = new Thread(() -> sample(started), "sampler");
        sampler.start();
        try (BufferedReader lines = reader(server)) {
            for (String line; (line = lines.readLine()) != null; ) {
                heard(line, started);
            }
        }
        int code = server.waitFor();
        sampler.interrupt();
        sampler.join(5000);
        note(String.format(Locale.ROOT, "A szerver %s után állt le, kód: %d%s", minutes(started), code,
                stopping ? " (te állítottad le)" : code == 137 || code == 9 ? " (az Android lőtte ki)" : " (magától)"));
        if (code != 0 || !ready) synchronized (tail) {
            note("Az utolsó sorok:\n" + String.join("\n", tail));
        }
        say(stopping ? "Vége. A világ elmentve." : "A szerver leállt. Az okát a jelentés tartalmazza.");
    }

    private void heard(String line, long started) {
        synchronized (tail) {
            tail.add(line);
            if (tail.size() > 40) tail.remove(0);
        }
        Matcher done = DONE.matcher(line);
        if (!ready && done.find()) {
            ready = true;
            note("Elindult " + minutes(started) + " alatt.");
            say("Fut a szerver!");
        }
        if (tickNext) {
            tickLine = line.replaceAll("^\\[[^]]*]:?\\s*", "").trim();
            tickNext = false;
        }
        if (line.contains("tick times (avg/min/max)")) tickNext = true;
        if (line.contains("TPS from last")) tpsLine = line.substring(line.indexOf(": ", line.indexOf("TPS")) + 2).trim();
        if (line.contains(" joined the game") || line.contains(" left the game")) note(line);
    }

    /** Every half minute: how the server and the phone are doing. New land is made in the first few minutes. */
    private void sample(long started) {
        long before = SystemClock.elapsedRealtime();
        int round = 0;
        try {
            while (true) {
                Thread.sleep(SAMPLE_MS);
                long now = SystemClock.elapsedRealtime();
                if (now - before > SAMPLE_MS * 2) note("A telefon " + (now - before) / 1000 + " mp-re megállította az appot.");
                before = now;
                if (!ready || stopping) continue;
                send("tps");
                send("mspt");
                Thread.sleep(1500);
                boolean screen = ((PowerManager) getSystemService(POWER_SERVICE)).isInteractive();
                String line = String.format(Locale.ROOT, "%s | TPS %s | tick %s | szabad %.1f GB | akku %.1f °C | képernyő %s%s",
                        minutes(started), tpsLine, tickLine, Phone.memory(this).availMem / 1073741824.0,
                        Phone.batteryTemperature(this), screen ? "be" : "ki", round < 8 ? " | új területet készít" : "");
                note(line);
                say("Fut a szerver! " + line);
                // Eight areas of 121 chunks, far from each other: like players walking into new land.
                if (round < 8) {
                    int x = 2000 + round * 1000;
                    if (round > 0) send("forceload remove all");
                    send("forceload add " + x + " 0 " + (x + 160) + " 160");
                } else if (round == 8) {
                    send("forceload remove all");
                }
                round++;
            }
        } catch (InterruptedException over) {
            // The server has stopped.
        }
    }

    private synchronized void send(String command) {
        Process process = server;
        if (process == null) return;
        try {
            OutputStream out = process.getOutputStream();
            out.write((command + "\n").getBytes(StandardCharsets.UTF_8));
            out.flush();
        } catch (IOException gone) {
            // It is stopping already.
        }
    }

    private void download(File target) throws Exception {
        File part = new File(target.getPath() + ".part");
        HttpURLConnection connection = (HttpURLConnection) new URL(PAPER_URL).openConnection();
        connection.setRequestProperty("User-Agent", "hearthost");
        connection.setConnectTimeout(20_000);
        connection.setReadTimeout(30_000);
        try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(part)) {
            byte[] buffer = new byte[1 << 16];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
        }
        if (!PAPER_SHA256.equals(sha256(part))) throw new IOException("a letöltött szerver sérült");
        if (!part.renameTo(target)) throw new IOException("a letöltött szerver nem menthető");
    }

    private static String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = Files.newInputStream(file.toPath())) {
            byte[] buffer = new byte[1 << 16];
            for (int n; (n = in.read(buffer)) > 0; ) digest.update(buffer, 0, n);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : digest.digest()) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    private static BufferedReader reader(Process process) {
        return new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8));
    }

    private static String minutes(long since) {
        long seconds = (SystemClock.elapsedRealtime() - since) / 1000;
        return String.format(Locale.ROOT, "%d:%02d", seconds / 60, seconds % 60);
    }

    private static void write(File file, String text) throws IOException {
        try (OutputStream out = new FileOutputStream(file)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }

    private void note(String line) {
        report.add(line);
        try {
            synchronized (report) {
                write(reportFile(this), String.join("\n", report) + "\n");
            }
        } catch (IOException ignored) {
            // The report still goes on in memory.
        }
    }

    private void say(String text) {
        status = text;
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(1, notification(text));
    }

    private Notification notification(String text) {
        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= 26) {
            ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(
                    new NotificationChannel("server", "Szerver", NotificationManager.IMPORTANCE_LOW));
            builder = new Notification.Builder(this, "server");
        } else {
            builder = new Notification.Builder(this);
        }
        return builder.setSmallIcon(android.R.drawable.stat_notify_sync_noanim).setContentTitle("Hearthost próba")
                .setContentText(text).setOngoing(running).setOnlyAlertOnce(true)
                .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
                        PendingIntent.FLAG_IMMUTABLE)).build();
    }
}
