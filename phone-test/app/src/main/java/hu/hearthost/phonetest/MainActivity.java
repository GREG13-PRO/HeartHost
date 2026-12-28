package hu.hearthost.phonetest;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.util.Linkify;
import android.view.View;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** One screen: what the phone is, start, stop, and the report to send on. */
public class MainActivity extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private TextView state;
    private TextView report;
    private CheckBox eula;
    private Button start;
    private Button stop;
    private Button share;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        int gap = Math.round(20 * getResources().getDisplayMetrics().density);
        page.setPadding(gap, gap, gap, gap * 2);

        text(page, "Hearthost telefonos próba", 24);
        text(page, "Elindít egy Minecraft-szervert ezen a telefonon, és leírja, hogy bírja. "
                + "Nagyjából 200 MB-ot tölt le, használj Wi-Fit. Hagyd futni legalább 15 percig, közben kapcsold ki a képernyőt is.", 16);
        text(page, Phone.describe(this), 14);

        eula = new CheckBox(this);
        eula.setContentDescription("eula");
        eula.setText("Elfogadom a Minecraft felhasználási feltételeit (EULA)");
        eula.setOnCheckedChangeListener((box, on) -> refresh());
        page.addView(eula);
        TextView link = text(page, "https://aka.ms/MinecraftEULA", 14);
        Linkify.addLinks(link, Linkify.WEB_URLS);

        start = button(page, "start", "Próba indítása", v -> {
            keepAwake();
            Intent intent = new Intent(this, TrialService.class);
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(intent);
            else startService(intent);
        });
        stop = button(page, "stop", "Leállítás", v -> startService(new Intent(this, TrialService.class).setAction(TrialService.STOP)));
        state = text(page, "", 18);
        share = button(page, "share", "Jelentés elküldése", v -> startActivity(Intent.createChooser(
                new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, report.getText().toString()), null)));
        report = text(page, "", 12);
        report.setTextIsSelectable(true);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(page);
        setContentView(scroll);
    }

    /** Without this Samsung puts the app to sleep once the screen is off. Android asks the person. */
    private void keepAwake() {
        PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
        if (power.isIgnoringBatteryOptimizations(getPackageName())) return;
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
        } catch (RuntimeException unavailable) {
            // The trial then shows what happens without it.
        }
    }

    private TextView text(LinearLayout page, String text, int size) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(size);
        view.setPadding(0, 0, 0, Math.round(12 * getResources().getDisplayMetrics().density));
        page.addView(view);
        return view;
    }

    private Button button(LinearLayout page, String name, String label, View.OnClickListener action) {
        Button view = new Button(this);
        view.setContentDescription(name);
        view.setText(label);
        view.setOnClickListener(action);
        page.addView(view);
        return view;
    }

    private void refresh() {
        boolean running = TrialService.running;
        start.setEnabled(!running && eula.isChecked());
        stop.setEnabled(running);
        String address = Phone.address();
        state.setText(running && address != null
                ? TrialService.status + "\n\nCsatlakozás ugyanarról a Wi-Firől, Minecraft 1.21.11: " + address
                : TrialService.status);
        try {
            String text = new String(Files.readAllBytes(TrialService.reportFile(this).toPath()), StandardCharsets.UTF_8);
            if (!text.contentEquals(report.getText())) report.setText(text);
        } catch (java.io.IOException none) {
            // Nothing written yet.
        }
        share.setEnabled(report.length() > 0);
    }

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            refresh();
            handler.postDelayed(this, 2000);
        }
    };

    @Override
    protected void onResume() {
        super.onResume();
        handler.post(tick);
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(tick);
        super.onPause();
    }
}
