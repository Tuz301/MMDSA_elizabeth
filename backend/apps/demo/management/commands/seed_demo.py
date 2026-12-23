from django.conf import settings
from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = "Erase the database and load the made-up demonstration data."

    def handle(self, *args, **options):
        # This erases every table, so it checks for itself where it is.
        if not getattr(settings, "DEMO_MODE", False):
            raise CommandError("seed_demo only runs under config.settings.demo.")
        from apps.demo.seed import load

        counts = load()
        self.stdout.write(", ".join(f"{name} {n}" for name, n in counts.items()))
