#!/usr/bin/env python3
"""Runs the trial on an emulator: ticks the box, starts it, waits for a real
Minecraft server to come up inside Android, and reads the app's own report."""

import importlib.util
import json
import socket
import time

spec = importlib.util.spec_from_file_location("smoke", "android/tools/smoke.py")
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)
APP = "hu.hearthost.phonetest"


def report():
    return smoke.adb("shell", "run-as", APP, "cat", "files/report.txt", capture=True, check=False).decode("utf-8", "replace")


def varint(number):
    out = b""
    while True:
        byte, number = number & 0x7F, number >> 7
        out += bytes([byte | (0x80 if number else 0)])
        if not number:
            return out


def ask_status(port):
    """What a Minecraft client asks before joining."""
    def packet(data):
        return varint(len(data)) + data

    with socket.create_connection(("127.0.0.1", port), timeout=20) as link:
        host = b"localhost"
        link.sendall(packet(b"\0" + varint(774) + varint(len(host)) + host + port.to_bytes(2, "big") + b"\1") + packet(b"\0"))
        data = b""
        while b"}" not in data or data.count(b"{") > data.count(b"}"):
            more = link.recv(4096)
            if not more:
                break
            data += more
    return json.loads(data[data.index(b"{"):].decode("utf-8"))


def main():
    smoke.adb("install", "-r", "phone-test/app/build/outputs/apk/debug/app-debug.apk")
    # Android asks the person about these; there is nobody here to answer.
    smoke.adb("shell", "dumpsys", "deviceidle", "whitelist", f"+{APP}", check=False)
    smoke.adb("shell", "pm", "grant", APP, "android.permission.POST_NOTIFICATIONS", check=False)
    smoke.adb("shell", "am", "start", "-n", f"{APP}/.MainActivity")
    time.sleep(6)
    smoke.tap("eula", "ui-1.xml")
    time.sleep(3)
    smoke.tap("start", "ui-2.xml")
    deadline = time.time() + 15 * 60
    while "TPS" not in report():
        said = report()
        if "HIBA" in said or "állt le" in said or time.time() > deadline:
            print(said)
            smoke.screenshot("phone-failed.png")
            print(smoke.adb("logcat", "-d", "-t", "150", capture=True).decode("utf-8", "replace"))
            raise SystemExit("the server did not come up: " + " / ".join(said.splitlines()[-6:]))
        time.sleep(10)
    smoke.adb("forward", "tcp:25570", "tcp:25565")
    print("PASS: the server answers:", ask_status(25570)["version"])
    # Off, as it will be on a shelf; the report has to go on.
    smoke.adb("shell", "input", "keyevent", "KEYCODE_SLEEP")
    time.sleep(150)
    smoke.adb("shell", "input", "keyevent", "KEYCODE_WAKEUP")
    smoke.adb("shell", "wm", "dismiss-keyguard", check=False)
    time.sleep(3)
    if "képernyő ki" not in report():
        raise SystemExit("nothing was written down while the screen was off")
    smoke.screenshot("phone-running.png")
    smoke.tap("stop", "ui-3.xml")
    for _ in range(30):
        if "állt le" in report():
            break
        time.sleep(3)
    said = report()
    print(said)
    print("::notice::" + said.replace("%", "%25").replace("\n", "%0A"))
    if "kód: 0 (te állítottad le)" not in said:
        raise SystemExit("the server did not close properly")
    print("PASS: it closed and saved")


if __name__ == "__main__":
    try:
        main()
    except BaseException as problem:
        if not isinstance(problem, SystemExit) or problem.code:
            print(f"::error::{type(problem).__name__}: {problem}".replace("\n", " "))
        raise
