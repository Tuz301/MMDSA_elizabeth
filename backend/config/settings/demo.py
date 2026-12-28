"""
Public demonstration settings. Made-up data only.

The demonstration sign-in lives in apps.demo, which only this module installs.
The pilot settings do not import it, so one-click entry cannot be switched on
in an environment that holds patient data.
"""

import os

from .base import *  # noqa: F401,F403

DEMO_MODE = True
DEBUG = False
ALLOWED_HOSTS = os.environ.get("ALLOWED_HOSTS", "localhost,.vercel.app").split(",")
ROOT_URLCONF = "config.urls_demo"
INSTALLED_APPS += ["apps.demo"]  # noqa: F405

REST_FRAMEWORK["DEFAULT_AUTHENTICATION_CLASSES"] = [  # noqa: F405
    "apps.demo.auth.DemoAuthentication",
]
# Every visitor in one role shares one account, so the per-user ceiling is a
# per-role ceiling here.
# shortcut: counts live in each server process, move to a shared cache if the
# link is ever abused.
REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]["user"] = "6000/hour"  # noqa: F405
REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]["sync"] = "3000/hour"  # noqa: F405

SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

# No message can leave this environment: there is no gateway key and no broker.
TERMII["API_KEY"] = ""  # noqa: F405
WHATSAPP["TOKEN"] = ""  # noqa: F405
CELERY_TASK_ALWAYS_EAGER = True

if os.environ.get("USE_SQLITE") == "1":
    DATABASES["default"] = {  # noqa: F405
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": BASE_DIR / "demo.sqlite3",  # noqa: F405
    }
else:
    # The hosted database is reached through a transaction pooler.
    DATABASES["default"]["DISABLE_SERVER_SIDE_CURSORS"] = True  # noqa: F405
    DATABASES["default"]["CONN_MAX_AGE"] = 0  # noqa: F405
