"""
Discards identifiers that a visitor types into the public demonstration.

A banner asks people not to enter real patients. This is what holds when
somebody does it anyway. The seed writes in bulk, which does not send signals,
so its own made-up values are untouched.
"""

from decimal import Decimal

from django.db.models.signals import pre_save
from django.dispatch import receiver

from apps.registry.models import Client, Infant, MentorMother
from apps.visits.models import HomeVisit

PLACEHOLDER = "Demo (not stored)"
MADE_UP_PHONE = "+23480000"

_NAMES = ("full_name", "given_name", "household_address", "hospital_number")
_PHONES = ("phone_number", "alternate_phone_number")


@receiver(pre_save, sender=Client)
@receiver(pre_save, sender=Infant)
@receiver(pre_save, sender=MentorMother)
def discard_typed_identifiers(sender, instance, **kwargs):
    for name in _NAMES:
        value = getattr(instance, name, "")
        if value and not value.startswith("Demo"):
            setattr(instance, name, PLACEHOLDER)
    for name in _PHONES:
        value = getattr(instance, name, "")
        if value and not value.startswith(MADE_UP_PHONE):
            setattr(instance, name, f"{MADE_UP_PHONE}00000")
    if instance._state.adding and hasattr(instance, "household_latitude"):
        instance.household_latitude = instance.household_longitude = None


@receiver(pre_save, sender=HomeVisit)
def discard_where_the_tester_is(sender, instance, **kwargs):
    """
    A visit from the phone app carries the position of a real person.

    Everybody can open the demonstration, so that position never reaches the
    database. The visit gets a point beside the made-up household instead.
    """
    if not instance._state.adding:
        return
    if instance.notes:
        instance.notes = PLACEHOLDER
    if instance.latitude is None:
        return
    household = instance.client
    if household.household_latitude is None:
        instance.latitude = instance.longitude = None
    else:
        instance.latitude = household.household_latitude + Decimal("0.0003")
        instance.longitude = household.household_longitude
