"""
Cognito JWT authentication for the REST API.

The token is verified against the Cognito JSON Web Key Set. Three checks are
made in order: the signature, the audience, and the issuer. A token that fails
any of them is rejected without a database query, so an attacker cannot use the
authentication path to probe for valid usernames.

The Django user row is matched on the Cognito subject identifier, never on the
username. A username can be changed in the identity pool. The subject cannot.
"""

from __future__ import annotations

import time
from typing import Any

import jwt
from django.conf import settings
from rest_framework import authentication, exceptions

from .models import User

_jwks_cache: dict[str, Any] = {"keys": None, "fetched_at": 0.0}


def _issuer() -> str:
    cfg = settings.COGNITO
    return f"https://cognito-idp.{cfg['REGION']}.amazonaws.com/{cfg['USER_POOL_ID']}"


def _jwks() -> Any:
    """Fetch and cache the signing keys."""
    ttl = settings.COGNITO["JWKS_CACHE_SECONDS"]
    if _jwks_cache["keys"] and time.time() - _jwks_cache["fetched_at"] < ttl:
        return _jwks_cache["keys"]

    client = jwt.PyJWKClient(f"{_issuer()}/.well-known/jwks.json", timeout=5)
    _jwks_cache["keys"] = client
    _jwks_cache["fetched_at"] = time.time()
    return client


class CognitoJWTAuthentication(authentication.BaseAuthentication):
    keyword = "Bearer"

    def authenticate(self, request):
        header = authentication.get_authorization_header(request).split()
        if not header or header[0].lower() != self.keyword.lower().encode():
            return None
        if len(header) != 2:
            raise exceptions.AuthenticationFailed("Malformed authorisation header.")

        token = header[1].decode()
        claims = self._decode(token)

        subject = claims.get("sub")
        try:
            user = User.objects.select_related("facility", "lga", "state").get(
                cognito_sub=subject
            )
        except User.DoesNotExist as exc:
            raise exceptions.AuthenticationFailed(
                "This identity has no account in the programme register. "
                "An administrator must create it."
            ) from exc

        if not user.is_active_account:
            raise exceptions.AuthenticationFailed("This account is disabled.")

        return (user, token)

    def _decode(self, token: str) -> dict[str, Any]:
        """
        Verify signature and issuer, then verify the client binding by token
        kind.

        Cognito issues two token kinds and they carry the client identifier
        in different claims: an ID token has aud, an access token has
        client_id and no aud at all. Passing audience= to jwt.decode would
        therefore reject every real access token — the token the dashboard
        actually sends. The check runs manually instead, keyed on token_use.

        With no client ids configured the check cannot run, and a check that
        cannot run denies. The previous behaviour — skipping audience
        verification when the list was empty — was fail-open.
        """
        cfg = settings.COGNITO
        client_ids = {
            a for a in (cfg["MOBILE_CLIENT_ID"], cfg["WEB_CLIENT_ID"]) if a
        }
        if not client_ids:
            raise exceptions.AuthenticationFailed(
                "No Cognito client is configured, so no token can be accepted."
            )
        try:
            signing_key = _jwks().get_signing_key_from_jwt(token)
            claims = jwt.decode(
                token,
                signing_key.key,
                algorithms=["RS256"],
                issuer=_issuer(),
                # The client binding is verified manually below, keyed on
                # token_use, because the claim that names the client differs
                # by token kind. PyJWT's own aud check cannot express that.
                options={"require": ["exp", "iat", "sub"], "verify_aud": False},
            )
        except jwt.ExpiredSignatureError as exc:
            raise exceptions.AuthenticationFailed("The token has expired.") from exc
        except jwt.InvalidTokenError as exc:
            raise exceptions.AuthenticationFailed("The token is not valid.") from exc

        token_use = claims.get("token_use")
        if token_use == "access":
            bound_client = claims.get("client_id")
        elif token_use == "id":
            bound_client = claims.get("aud")
        else:
            raise exceptions.AuthenticationFailed("The token kind is not recognised.")

        if bound_client not in client_ids:
            raise exceptions.AuthenticationFailed(
                "The token was issued to an unknown client."
            )
        return claims

    def authenticate_header(self, request):
        return self.keyword


# Declares the bearer scheme in the OpenAPI schema. Without it,
# drf-spectacular cannot see how the API is authenticated and publishes a
# schema with no security scheme at all.
try:  # pragma: no cover - import guard for environments without spectacular
    from drf_spectacular.extensions import OpenApiAuthenticationExtension

    class CognitoJWTScheme(OpenApiAuthenticationExtension):
        target_class = "apps.accounts.authentication.CognitoJWTAuthentication"
        name = "cognitoJwt"

        def get_security_definition(self, auto_schema):
            return {
                "type": "http",
                "scheme": "bearer",
                "bearerFormat": "JWT",
                "description": "An AWS Cognito access token.",
            }
except ImportError:  # pragma: no cover
    pass
