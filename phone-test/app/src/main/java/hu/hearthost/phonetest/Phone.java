package hu.hearthost.phonetest;

import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.BatteryManager;
import android.os.Build;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Collections;
import java.util.Locale;

/** What the phone is, and how it is doing right now. */
final class Phone {
    private Phone() {}

    static boolean is64Bit() {
        return Build.SUPPORTED_64_BIT_ABIS.length > 0;
    }

    static ActivityManager.MemoryInfo memory(Context context) {
        ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
        ((ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE)).getMemoryInfo(info);
        return info;
    }

    static double batteryTemperature(Context context) {
        Intent battery = context.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        return battery == null ? 0 : battery.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) / 10.0;
    }

    static String describe(Context context) {
        ActivityManager.MemoryInfo memory = memory(context);
        return String.format(Locale.ROOT,
                "Telefon: %s %s\nAndroid: %s\n64 bites rendszer: %s (%s)\nProcesszormagok: %d\n"
                        + "Memória: %.1f GB, ebből szabad %.1f GB\nSzabad tárhely: %.1f GB\nAkku: %.1f °C",
                Build.MANUFACTURER, Build.MODEL, Build.VERSION.RELEASE,
                is64Bit() ? "igen" : "NEM", String.join(", ", Build.SUPPORTED_ABIS),
                Runtime.getRuntime().availableProcessors(),
                memory.totalMem / 1073741824.0, memory.availMem / 1073741824.0,
                context.getFilesDir().getUsableSpace() / 1073741824.0, batteryTemperature(context));
    }

    /** The address somebody on the same Wi-Fi joins at. */
    static String address() {
        try {
            for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!network.isUp() || network.isLoopback() || !network.getName().startsWith("wlan")) continue;
                for (InetAddress address : Collections.list(network.getInetAddresses())) {
                    if (address instanceof Inet4Address) return address.getHostAddress();
                }
            }
        } catch (Exception ignored) {
            // No network is an answer too.
        }
        return null;
    }
}
