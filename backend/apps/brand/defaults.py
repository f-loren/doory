"""The brand kit every new account starts with (`BRAND_KIT_FILE`): a name, colours, font roles and logo files.

```json
{"name": "Club", "colors": [{"name": "Paper", "hex": "#f3f1ea"}],
 "fonts": [{"role": "heading", "family": "Jost"}], "logos": ["logo.svg"]}
```

Logo paths are relative to the JSON file. Without the setting nothing happens.
"""

import json
import logging
from pathlib import Path

from django.conf import settings

from apps.assets.services import create_asset

from .models import BrandKit
from .serializers import BrandKitSerializer
from .services import create_kit

logger = logging.getLogger(__name__)


def give_default_kit(user) -> BrandKit | None:
    """Create the configured kit for `user`, once: a user who already has a kit of that name is left alone.
    It becomes the default kit unless the user already has one. Returns None when there is nothing to do."""
    if not settings.BRAND_KIT_FILE:
        return None
    path = Path(settings.BRAND_KIT_FILE)
    spec = json.loads(path.read_text(encoding="utf-8"))
    colors = [{"id": f"c{i}", **color} for i, color in enumerate(spec.get("colors", []), 1)]
    fields = BrandKitSerializer(
        data={**{k: spec[k] for k in ("name", "fonts") if k in spec}, "colors": colors}
    )
    fields.is_valid(raise_exception=True)
    data = dict(fields.validated_data)
    if BrandKit.objects.filter(owner=user, name=data["name"]).exists():
        return None
    logos = [
        create_asset(user, (path.parent / name).read_bytes(), name=Path(name).stem, tags=["brand"])
        for name in spec.get("logos", [])
    ]
    data["logo_ids"] = [logo.pk for logo in logos]
    data["is_default"] = not BrandKit.objects.filter(owner=user, is_default=True).exists()
    return create_kit(user, data)


def give_default_kit_safely(user) -> None:
    """For sign-up: a broken file or a full quota is logged and never stops the account being made."""
    try:
        give_default_kit(user)
    except Exception:
        logger.exception("Could not give the default brand kit to %s", user.pk)
