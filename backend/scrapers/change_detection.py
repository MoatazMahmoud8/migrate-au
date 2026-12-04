"""
Structured change detection for the highest-value migrate-au datasets.

Why this exists
---------------
The legacy scrapers (home_affairs.py, anzsco.py, state_nominations.py) hash
raw page text: ``sha256(" ".join(el.get_text(...)))[:16]``. That approach:

* fires on cosmetic changes (whitespace, punctuation, reordered nav text,
  a reformatted date) — false positives that train admins to ignore drafts;
* cannot say *what* changed — the notification body is the first 80 chars of
  the page or a generic "has been updated. Tap to see the changes.";
* cannot distinguish a $5 fee rise from a $4,000 one.

This module replaces hash-of-text with **structured diffing** for the two
datasets where a precise old→new statement is possible and valuable:

1. Visa application charges (fees), per subclass.
2. Points-test parameters (minimum points threshold), per subclass.
3. Processing times (50th / 90th percentile), per subclass + stream.

Pipeline:  raw scraped values ──► normalise ──► diff vs baseline snapshot
           ──► list[Change] ──► plain-language summary (notification text)

Normalisation rules (the anti-false-positive layer):
* Fees: "AUD $6,135", "$6135", "6,135.00", "AUD 6135" all → int 6135.
  "Free" / "No charge" / "$0" all → 0. Ranges keep both ends.
* Text: Unicode NFKC, case-folded, all whitespace runs collapsed,
  currency symbols / thousands separators removed, trailing punctuation
  stripped. A change that disappears after normalisation is NOT a change.
* Processing times: "90 days", "3 months", "3 month" are kept as canonical
  (value, unit) pairs — days are NOT silently converted to months, because
  Home Affairs itself switches units when a time crosses a threshold and
  that switch is itself worth reporting verbatim.

No network, no Firestore, no FCM in this module — it is pure and unit
testable. Callers persist the new snapshot as the next baseline.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from typing import Any, Optional

# --------------------------------------------------------------------------
# Normalisation
# --------------------------------------------------------------------------

_FREE_WORDS = {"free", "no charge", "nil", "$0", "aud $0", "0"}


def normalize_text(value: Any) -> str:
    """Canonical form of a free-text value for comparison purposes."""
    if value is None:
        return ""
    text = unicodedata.normalize("NFKC", str(value))
    text = text.casefold()
    text = text.replace("\u00a0", " ")          # non-breaking space
    text = re.sub(r"\s+", " ", text).strip()
    text = text.strip(" .;:,")                   # trailing punctuation noise
    return text


def parse_fee(value: Any) -> Optional[int]:
    """
    Parse a fee in any format the repo / DHA uses into whole AUD dollars.

    >>> parse_fee("AUD $6,135"), parse_fee("$6135"), parse_fee("6,135.00")
    (6135, 6135, 6135)
    >>> parse_fee("Free"), parse_fee("No charge")
    (0, 0)
    >>> parse_fee("not a fee") is None
    True
    """
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return int(value)
    text = normalize_text(value)
    if text in _FREE_WORDS:
        return 0
    digits = re.sub(r"[^0-9.]", "", text.replace(",", ""))
    if not digits:
        return None
    try:
        return int(float(digits))
    except ValueError:
        return None


def parse_fee_range(value: Any) -> Optional[tuple[int, int]]:
    """Parse "AUD $10,280–$11,035" → (10280, 11035); single fee → (n, n)."""
    if value is None:
        return None
    parts = re.split(r"[–—-]", str(value))
    parsed = [parse_fee(p) for p in parts if normalize_text(p)]
    parsed = [p for p in parsed if p is not None]
    if not parsed:
        return None
    return (parsed[0], parsed[-1])


_DURATION_RE = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*(day|days|week|weeks|month|months|year|years)\s*$", re.I)


def normalize_duration(value: Any) -> Optional[tuple[float, str]]:
    """"9 Months" / "9 month" → (9.0, 'months'); "90 days" → (90.0, 'days')."""
    if value is None:
        return None
    m = _DURATION_RE.match(normalize_text(value))
    if not m:
        return None
    unit = m.group(2)
    if not unit.endswith("s"):
        unit += "s"
    return (float(m.group(1)), unit)


def format_fee(amount: Optional[int]) -> str:
    if amount is None:
        return "unknown"
    if amount == 0:
        return "Free (no charge)"
    return f"AUD ${amount:,}"


def format_duration(norm: Optional[tuple[float, str]]) -> str:
    if norm is None:
        return "unknown"
    value, unit = norm
    if value == int(value):
        value = int(value)  # type: ignore[assignment]
    return f"{value} {unit}"


# --------------------------------------------------------------------------
# Official source URLs
# --------------------------------------------------------------------------
# Every change alert promises a Home Affairs source link, so each dataset
# resolves to the exact official page the backend scrapers themselves read:
#
# * visa_fees — scrapers/home_affairs.py `scrape_fees()` reads the
#   per-subclass visa listing page ``f"{FEE_BASE}/{slug}"``, where
#   FEE_BASE = "https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing"
#   and the subclass → slug mapping is its FEE_VISAS table (copied verbatim
#   below). Unknown subclasses fall back to FEE_BASE itself.
# * points — scrapers/home_affairs.py SOURCES entry "points_test" scrapes
#   "https://immi.homeaffairs.gov.au/visas/working-in-australia/skillselect"
#   (the SkillSelect page).
# * processing_times — scrapers/processing_times.py PROCESSING_TIMES_URL =
#   "https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-processing-times/global-visa-processing-times".

_FEE_BASE = "https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing"

# Copied verbatim from scrapers/home_affairs.py FEE_VISAS.
_FEE_SLUGS: dict[str, str] = {
    "189": "skilled-independent-189",
    "190": "skilled-nominated-190",
    "491": "skilled-work-regional-provisional-491",
    "191": "skilled-regional-191",
    "485": "temporary-graduate-485",
    "482": "temporary-skill-shortage-482",
    "186": "employer-nomination-scheme-186",
    "494": "skilled-employer-sponsored-regional-494",
    "417": "work-holiday-417",
    "462": "work-holiday-462",
    "500": "student-500",
    "590": "student-590",
    "600": "visitor-600",
    "820": "partner-onshore",
    "300": "prospective-marriage-300",
    "103": "parent-103",
    "804": "aged-parent-804",
    "143": "contributory-parent-143",
    "864": "contributory-aged-parent-864",
    "887": "skilled-regional-887",
    "858": "distinguished-talent-858",
    "132": "business-talent-permanent-132",
    "188": "business-innovation-and-investment-188",
}

_POINTS_SOURCE_URL = "https://immi.homeaffairs.gov.au/visas/working-in-australia/skillselect"
_PROCESSING_TIMES_SOURCE_URL = (
    "https://immi.homeaffairs.gov.au/visas/getting-a-visa/"
    "visa-processing-times/global-visa-processing-times"
)


def default_source_url(dataset: str, subclass: str) -> str:
    """Official Home Affairs source URL for a dataset (see notes above)."""
    if dataset == "visa_fees":
        slug = _FEE_SLUGS.get(str(subclass))
        return f"{_FEE_BASE}/{slug}" if slug else _FEE_BASE
    if dataset == "points":
        return _POINTS_SOURCE_URL
    if dataset == "processing_times":
        return _PROCESSING_TIMES_SOURCE_URL
    return _FEE_BASE


# --------------------------------------------------------------------------
# Changes
# --------------------------------------------------------------------------

@dataclass
class Change:
    dataset: str            # "visa_fees" | "points" | "processing_times"
    subclass: str
    field: str              # "fee" | "min_points" | "p50" | "p90" (+ stream)
    old: Any
    new: Any
    stream: Optional[str] = None
    source_url: Optional[str] = None

    def __post_init__(self) -> None:
        if not self.source_url:
            self.source_url = default_source_url(self.dataset, self.subclass)

    def summary(self) -> str:
        """One plain-language sentence — the exact text a user should read."""
        if self.dataset == "visa_fees":
            old_f, new_f = parse_fee_range(self.old), parse_fee_range(self.new)
            if old_f and new_f and old_f == new_f:
                raise ValueError("not a real change after normalisation")
            if old_f and new_f and old_f[0] == old_f[1] and new_f[0] == new_f[1]:
                delta = new_f[0] - old_f[0]
                direction = f" (up {format_fee(abs(delta))})" if delta > 0 else \
                            f" (down {format_fee(abs(delta))})" if delta < 0 else ""
                return (f"Subclass {self.subclass}: visa application fee changed "
                        f"{format_fee(old_f[0])} → {format_fee(new_f[0])}{direction}.")
            return (f"Subclass {self.subclass}: visa application fee changed "
                    f"{self.old} → {self.new}.")
        if self.dataset == "points":
            return (f"Subclass {self.subclass}: minimum points changed "
                    f"{self.old} → {self.new}.")
        if self.dataset == "processing_times":
            where = f" ({self.stream})" if self.stream else ""
            label = "50% processing time" if self.field == "p50" else "90% processing time"
            return (f"Subclass {self.subclass}{where}: {label} changed "
                    f"{format_duration(normalize_duration(self.old))} → "
                    f"{format_duration(normalize_duration(self.new))}.")
        return f"Subclass {self.subclass}: {self.field} changed {self.old} → {self.new}."

    def notification(self) -> dict:
        """FCM-ready title/body pair (NOT sent by this module)."""
        source_url = self.source_url or default_source_url(self.dataset, self.subclass)
        # Append the source line to the body itself so the Home Affairs link
        # renders anywhere the body is shown, including the in-app Updates
        # feed — not only in clients that read a separate source_url field.
        body = f"{self.summary()}\nSource: {source_url}"
        titles = {
            "visa_fees": f"💰 Subclass {self.subclass} fee changed",
            "points": f"🎯 Subclass {self.subclass} points threshold changed",
            "processing_times": f"⏱️ Subclass {self.subclass} processing time changed",
        }
        return {
            "title": titles.get(self.dataset, f"Subclass {self.subclass} changed"),
            "body": body,
            "topic": {"visa_fees": "visa_fees", "points": "skillselect",
                      "processing_times": "processing_times"}[self.dataset],
            "subclass": self.subclass,
            "dataset": self.dataset,
            "old_value": self.old,
            "new_value": self.new,
            "source_url": source_url,
        }


# --------------------------------------------------------------------------
# Diffing
# --------------------------------------------------------------------------

def diff_fee_snapshots(old: dict[str, Any], new: dict[str, Any]) -> list[Change]:
    """Diff two {subclass: fee-string-or-number} snapshots, normalised."""
    changes: list[Change] = []
    for subclass in sorted(set(old) | set(new)):
        old_r, new_r = parse_fee_range(old.get(subclass)), parse_fee_range(new.get(subclass))
        if old_r == new_r:
            continue  # identical, or differs only cosmetically
        changes.append(Change("visa_fees", subclass, "fee",
                              old.get(subclass), new.get(subclass)))
    return changes


def diff_points_snapshots(old: dict[str, Any], new: dict[str, Any]) -> list[Change]:
    """Diff two {subclass: min_points} snapshots."""
    changes: list[Change] = []
    for subclass in sorted(set(old) | set(new)):
        try:
            old_p = int(old[subclass]) if old.get(subclass) is not None else None
            new_p = int(new[subclass]) if new.get(subclass) is not None else None
        except (TypeError, ValueError):
            continue
        if old_p != new_p:
            changes.append(Change("points", subclass, "min_points", old_p, new_p))
    return changes


def diff_processing_snapshots(old: dict[str, Any], new: dict[str, Any]) -> list[Change]:
    """
    Diff two {subclass: [{name, p50, p90}, ...]} snapshots (the shape used by
    constants/processingTimes.ts and the DHA GPT API sync).
    """
    changes: list[Change] = []
    for subclass in sorted(set(old) | set(new)):
        def by_stream(streams):
            out = {}
            for s in streams or []:
                out[normalize_text(s.get("name") or "Standard")] = s
            return out
        old_s, new_s = by_stream(old.get(subclass)), by_stream(new.get(subclass))
        for key in sorted(set(old_s) | set(new_s)):
            o, n = old_s.get(key, {}), new_s.get(key, {})
            stream_name = (n or o).get("name") or None
            for fld in ("p50", "p90"):
                if normalize_duration(o.get(fld)) != normalize_duration(n.get(fld)):
                    changes.append(Change("processing_times", subclass, fld,
                                          o.get(fld), n.get(fld), stream=stream_name))
    return changes


def summarize_changes(changes: list[Change]) -> list[dict]:
    """All changes as notification dicts, fees first (highest user impact)."""
    order = {"visa_fees": 0, "points": 1, "processing_times": 2}
    return [c.notification() for c in sorted(changes, key=lambda c: (order[c.dataset], c.subclass))]
