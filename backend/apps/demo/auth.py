"""One-click sign-in for the public demonstration. Never installed in the pilot."""

from __future__ import annotations

from django.core import signing
from rest_framework import authentication, exceptions

from apps.accounts.models import Role, User

SALT = "mmdsa.demo.session"
MAX_AGE_SECONDS = 12 * 3600

#: One shared account per tier of the access matrix.
DEMO_USERNAMES = {
    Role.MENTOR_MOTHER: "demo.mentor",
    Role.FACILITY_SUPERVISOR: "demo.supervisor",
    Role.LGA_COORDINATOR: "demo.lga",
    Role.STATE_MANAGER: "demo.state",
    Role.SYSTEM_ADMIN: "demo.admin",
}


def issue_token(role: Role) -> str:
    return signing.dumps(role.value, salt=SALT)


class DemoAuthentication(authentication.BaseAuthentication):
    def authenticate(self, request):
        header = authentication.get_authorization_header(request).split()
        if len(header) != 2 or header[0].lower() != b"bearer":
            return None
        try:
            role = signing.loads(
                header[1].decode("latin-1"), salt=SALT, max_age=MAX_AGE_SECONDS
            )
        except signing.BadSignature as exc:
            raise exceptions.AuthenticationFailed(
                "The demonstration session has ended. Choose a role again."
            ) from exc

        user = (
            User.objects.select_related("facility", "lga", "state")
            .filter(username=DEMO_USERNAMES[Role(role)])
            .first()
        )
        if user is None or not user.is_active_account:
            raise exceptions.AuthenticationFailed("The demonstration is reloading.")

        # The accounts are shared. One visitor must not be able to disable or
        # rename the account that the next visitor needs.
        if (
            request.method not in ("GET", "HEAD", "OPTIONS")
            and "/accounts/" in request.path
        ):
            raise exceptions.PermissionDenied(
                "User accounts are read-only in the demonstration."
            )
        return (user, None)

    def authenticate_header(self, request):
        return "Bearer"
