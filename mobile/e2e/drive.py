"""
Uses the installed app as a mentor mother does, on an Android emulator.

It taps by the words on the screen, takes the network away in the middle of a
visit, kills the app, and then reads the storage of the phone to see what a
thief would find. It talks to the live demonstration, which holds made-up data.
"""

import json
import pathlib
import re
import subprocess
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET

APP = "ng.mmdsa.demo"
API = "https://mmdsa-demo.vercel.app/api/v1"
OUT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "e2e-out")
OUT.mkdir(exist_ok=True)
bad: list[str] = []


def adb(*args: str, binary=False, check=False):
    done = subprocess.run(["adb", *args], capture_output=True, timeout=120, check=check)
    return done.stdout if binary else done.stdout.decode(errors="replace")


def sh(command: str) -> str:
    return adb("shell", command)


def ok(name: str, value, detail="") -> None:
    print("pass" if value else "FAIL", name, "" if value else detail, flush=True)
    if not value:
        bad.append(name)
        shot(f"fail-{len(bad)}")
        print("  on screen:", [t for t, _ in nodes()][:40], flush=True)


def shot(name: str) -> None:
    (OUT / f"{name}.png").write_bytes(adb("exec-out", "screencap", "-p", binary=True))


def nodes() -> list[tuple[str, tuple[int, int]]]:
    """Every word on the screen, with the middle of its place."""
    for _ in range(4):
        sh("uiautomator dump /sdcard/w.xml")
        text = sh("cat /sdcard/w.xml")
        try:
            tree = ET.fromstring(text[text.index("<?xml"):])
        except (ValueError, ET.ParseError):
            time.sleep(1)
            continue
        found = []
        for node in tree.iter("node"):
            words = node.get("content-desc") or node.get("text") or ""
            x1, y1, x2, y2 = map(int, re.findall(r"-?\d+", node.get("bounds", "[0,0][0,0]")))
            if words and x2 > x1 and y2 > y1:
                found.append((words, ((x1 + x2) // 2, (y1 + y2) // 2)))
        return found
    return []


def find(pattern: str, wait=25.0):
    end = time.time() + wait
    while True:
        for words, place in nodes():
            if re.search(pattern, words):
                return words, place
        if time.time() > end:
            return None
        time.sleep(0.7)


def tap(pattern: str, wait=25.0, scroll=False) -> bool:
    for _ in range(7 if scroll else 1):
        found = find(pattern, 2 if scroll else wait)
        if found:
            sh("input tap {} {}".format(*found[1]))
            time.sleep(0.6)
            return True
        sh("input swipe 500 1300 500 700 250")
        time.sleep(0.8)
    ok(f"tap {pattern}", False)
    return False


def pin(numbers: str) -> None:
    places = {w: p for w, p in nodes() if re.fullmatch(r"\d", w)}
    for number in numbers:
        sh("input tap {} {}".format(*places[number]))
        time.sleep(0.25)
    time.sleep(1.2)


def network(on: bool) -> None:
    word = "enable" if on else "disable"
    sh(f"svc wifi {word}")
    sh(f"svc data {word}")
    for _ in range(40):
        time.sleep(1)
        # A ping does not leave the emulator, so ask Android.
        if ("VALIDATED" in sh("dumpsys connectivity | grep NetworkAgentInfo | grep -v NOT_VALIDATED")) == on:
            break
    else:
        print("INFO the network did not turn", word)
    time.sleep(3)


def start() -> None:
    """Opens the app, and says so if it does not stay open."""
    for attempt in range(4):
        said = sh(f"am start -W -n {APP}/.MainActivity")
        time.sleep(3)
        if APP in sh("dumpsys window | grep mCurrentFocus"):
            return
        print("INFO the app is not in front, try", attempt + 1, "|", " ".join(said.split())[:200])
        print("  running:", sh(f"pidof {APP}").strip() or "no", "| front:", sh("dumpsys window | grep mCurrentFocus").strip()[:200])
        crash = adb("logcat", "-b", "crash", "-d", "-v", "brief")
        if APP in crash:
            for line in crash.splitlines():
                if re.search(r"signal|Abort|Cause|Exception|Error|>>>", line) or re.search(r"#[01]\d pc", line):
                    print("  ", line[:600])
            print(adb("logcat", "-d", "-v", "brief", "ReactNativeJS:V", "AndroidRuntime:E", "ReactNative:W", "SoLoader:W", "libc:F", "*:S")[-4000:])
            bad.append("crash")
            sys.exit(1)
        time.sleep(10)


def visits_on_server() -> int:
    def call(path, token=None, body=None):
        request = urllib.request.Request(
            API + path, data=json.dumps(body).encode() if body else None,
            headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
        )
        return json.load(urllib.request.urlopen(request, timeout=60))

    token = call("/demo/session/", body={"role": "MENTOR_MOTHER"})["token"]
    return call("/visits/records/?limit=1", token)["count"]


def record(purpose: str, result: str) -> None:
    tap(r"^Record a visit$", scroll=True)
    asked = find(r"^Family CL-|^(Allow|ALLOW)$|While using the app|Google", 30)
    ok("no box from Google over the form", asked and "Google" not in asked[0])
    if asked and not asked[0].startswith("Family"):
        tap("^(Allow|ALLOW)$|While using the app")
    tap(r"^Family CL-")
    time.sleep(1)
    tap(f"^{purpose}$", scroll=True)
    tap(f"^{result}$", scroll=True)


sh("settings put system screen_off_timeout 1800000")
adb("root")
time.sleep(4)
adb("wait-for-device")
sh("settings put global window_animation_scale 0")
print("Android", sh("getprop ro.build.version.release").strip())
adb("emu", "geo", "fix", "7.3986", "9.0765")
adb("logcat", "-c")

# -- In ---------------------------------------------------------------------
start()
ok("the app opens", find("Start as a mentor mother", 90))
if bad:
    print(adb("logcat", "-d", "-v", "brief", "*:W")[-6000:])
    sys.exit(1)
shot("1-signin")
tap("Start as a mentor mother")
ok("asks for four numbers", find("Choose four numbers", 60))
pin("4829")
pin("4829")
ok("home opens with tasks", find("Your tasks|no open tasks", 60))
ok("first connection works", find("All sent", 60))
shot("2-home")

# -- A visit with no network --------------------------------------------------
before = visits_on_server()
network(False)
record("Routine support", "I met her")
time.sleep(20)
for _ in range(3):
    sh("input swipe 500 700 500 1500 250")
ok("the phone finds its place", find("Location found", 60))
shot("3-visit")
tap("^Save visit$")
ok("saves with no network", find("saved on this phone", 30))
tap("^Visits$")
ok("says that it waits", find("^On this phone$"))
shot("4-waiting")

# -- The app dies and comes back, still with no network ------------------------
sh(f"am force-stop {APP}")
start()
ok("locked after a restart", find("Your four numbers", 60))
shot("5-locked")
pin("1111")
ok("a wrong number does not open it", find("Not right"))
pin("4829")
tap("^Visits$", wait=40)
ok("the visit is still there", find("^On this phone$"))
ok("nothing reached the server", visits_on_server() == before)

# -- What a thief finds ---------------------------------------------------------
sh(f"rm -rf /sdcard/copy; cp -r /data/data/{APP} /sdcard/copy")
copy = OUT / "phone"
adb("pull", "/sdcard/copy", str(copy))
files = [f for f in copy.rglob("*") if f.is_file()] if copy.exists() else []
databases = [f for f in files if f.name.startswith("mmdsa.db")]
ok("the records file exists", databases, str(files)[:400])
ok("it is not readable as a database", all(b"SQLite format 3" not in f.read_bytes() for f in databases if f.name == "mmdsa.db"))
# The program itself is not here: these are only the files that the app wrote.
settings = [f for f in files if "shared_prefs" in f.parts]
ok("the key storage was read too", settings, str(files)[:400])
raw = b"".join(f.read_bytes() for f in files)
for name, secret in {
    "a family code": rb"CL-[A-Z]{2}-\d", "the four numbers": rb"4829", "a name": rb"Demo Client",
    "a visit": rb"visit_date\"", "the sign-in": rb"\"access\":",
}.items():
    hit = re.search(secret, raw)
    ok(f"no {name} in clear text", not hit, str(hit)[:200])

# -- The network returns ----------------------------------------------------------
network(True)
ok("sends by itself", find("All sent", 90))
ok("the server has one more visit", visits_on_server() == before + 1, str(visits_on_server() - before))
ok("the server confirmed the place", find("Place confirmed", 30))
shot("6-sent")

# -- Android sends it when the app is closed ----------------------------------------
network(False)
tap("^Home$")
record("Missed appointment", "She was not there")
tap("^Save visit$", scroll=True)
ok("second visit waits", find("saved on this phone", 30))
sh("input keyevent KEYCODE_HOME")
time.sleep(3)
sh(f"am kill {APP}")
time.sleep(2)
dead = not sh(f"pidof {APP}").strip()
network(True)
jobs = re.findall(rf"JOB #\S*?/(\d+): \S+ {re.escape(APP)}/", sh("dumpsys jobscheduler"))
print("app closed:", dead, "jobs:", jobs)
# Android waits half an hour. Move the clock instead.
sh("settings put global auto_time 0")
sh(f"date @{int(time.time()) + 2400}")
for job in jobs:
    print("  ", sh(f"cmd jobscheduler run -f {APP} {job}").strip()[:200])
for _ in range(20):
    time.sleep(3)
    if visits_on_server() == before + 2:
        break
background = visits_on_server() == before + 2
sh(f"date @{int(time.time())}")
print(adb("logcat", "-d", "-v", "brief", "-s", "WM-WorkerWrapper", "WM-GreedyScheduler", "BackgroundTaskWork", "BackgroundTaskScheduler", "ExpoBackgroundTask")[-1500:])
print("INFO background send:", background)
start()
if find("Your four numbers", 40):
    pin("4829")
ok("sent in the end", find("All sent", 90))
ok("each visit arrived one time", visits_on_server() == before + 2, str(visits_on_server() - before))

# -- The lock, dark mode, back, sign-out ------------------------------------------------
tap("^Families$")
tap("^Family CL-")
tap("^Show name and number$", scroll=True)
ok("shows a name when connected", find("Demo Client", 40))
shot("7-family")
sh("input keyevent KEYCODE_HOME")
time.sleep(65)
start()
ok("locks after a minute away", find("Your four numbers", 20))
pin("4829")
ok("the name is gone after the lock", find("Show name and number", 20))
sh("input keyevent KEYCODE_BACK")
ok("the back button returns", find("Search a code", 15))
sh("cmd uimode night yes")
time.sleep(2)
tap("^Home$")
time.sleep(1)
shot("8-dark")
tap("^Me$")
shot("9-me")
tap("^Sign out$", scroll=True)
ok("asks before sign-out", find("Sign out\\?", 10))
tap("^Sign out$", scroll=True)
ok("signs out", find("Start as a mentor mother", 40))

# -- Health --------------------------------------------------------------------------------
log = adb("logcat", "-d", "-v", "brief")
(OUT / "logcat.txt").write_text(log)
crashes = [l for l in log.splitlines() if "FATAL EXCEPTION" in l or ("ReactNativeJS" in l and l.startswith("E/"))]
ok("no crash", not crashes, "\n".join(crashes[:5]))
private = [l for l in log.splitlines() if "AccessibilityNodeInfoDumper" not in l and re.search(r"CL-[A-Z]{2}-\d|Demo Client", l)]
ok("nothing private in the log of the phone", not private, "\n".join(private[:12]))
shown = sh(f"dumpsys package {APP}")
granted = set(re.findall(r"android\.permission\.(\w+)", shown))
print("permissions:", sorted(granted))
ok("asks for nothing it does not need", not granted & {"CAMERA", "READ_CONTACTS", "RECORD_AUDIO", "READ_SMS", "ACCESS_BACKGROUND_LOCATION", "READ_EXTERNAL_STORAGE", "READ_MEDIA_IMAGES", "READ_PHONE_STATE"})
print("start time:", re.findall(r"TotalTime: \d+", sh(f"am force-stop {APP}; am start -W -n {APP}/.MainActivity")))
print("background:", background, "| failed:", bad)
sys.exit(bool(bad))
