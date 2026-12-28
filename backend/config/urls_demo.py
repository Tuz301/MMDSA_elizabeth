"""The normal routes, plus the demonstration sign-in and reload."""

from django.urls import path

from apps.demo import views

from .urls import urlpatterns as application_urls

urlpatterns = [
    path("api/v1/demo/session/", views.DemoSessionView.as_view(), name="demo-session"),
    path("api/v1/demo/reset/", views.reset, name="demo-reset"),
    *application_urls,
]
