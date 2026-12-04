"""
End-to-end simulated-change test for scrapers.change_detection.

Run:  cd backend && python -m pytest tests/test_change_detection.py -v
  or: cd backend && python tests/test_change_detection.py

Scenario (SIMULATED — no network, no Firestore, no push is sent):
  * The bundled baseline says Subclass 189 fee = "AUD $4,910" and the
    "new scrape" says "$6,135.00"  → a real change, must be reported as
    "Subclass 189: visa application fee changed AUD $4,910 → AUD $6,135
     (up AUD $1,225)."
  * Subclass 190 differs only cosmetically ("AUD $6,140" vs "$6140")
    → must produce NO change (the legacy text-hash would have fired).
  * Subclass 189 minimum points 65 → 70 → reported in plain language.
  * Subclass 189 processing time p50 "61 days" → "90 days", p90 unchanged
    after normalisation ("8 months" vs "8 Months") → exactly one change.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scrapers.change_detection import (  # noqa: E402
    diff_fee_snapshots,
    diff_points_snapshots,
    diff_processing_snapshots,
    parse_fee,
    summarize_changes,
)

BASELINE_FEES = {"189": "AUD $4,910", "190": "AUD $6,140", "485": "AUD $5,750"}
SCRAPED_FEES = {"189": "$6,135.00", "190": "$6140", "485": "AUD $5,750"}

BASELINE_POINTS = {"189": 65, "190": 65, "491": 65}
SCRAPED_POINTS = {"189": 70, "190": 65, "491": "65"}

BASELINE_PT = {"189": [{"name": "Points-tested stream", "p50": "61 days", "p90": "8 months"}]}
SCRAPED_PT = {"189": [{"name": "Points-tested stream", "p50": "90 days", "p90": "8 Months"}]}


def run_all():
    assert parse_fee("AUD $6,135") == parse_fee("$6135") == parse_fee("6,135.00") == 6135
    assert parse_fee("Free") == 0

    fee_changes = diff_fee_snapshots(BASELINE_FEES, SCRAPED_FEES)
    assert [c.subclass for c in fee_changes] == ["189"], fee_changes

    point_changes = diff_points_snapshots(BASELINE_POINTS, SCRAPED_POINTS)
    assert len(point_changes) == 1 and point_changes[0].new == 70

    pt_changes = diff_processing_snapshots(BASELINE_PT, SCRAPED_PT)
    assert len(pt_changes) == 1 and pt_changes[0].field == "p50", pt_changes

    notifications = summarize_changes(fee_changes + point_changes + pt_changes)
    for n in notifications:
        print(f"TITLE: {n['title']}")
        print(f"BODY:  {n['body']}")
        print(f"TOPIC: {n['topic']}  subclass={n['subclass']} dataset={n['dataset']}")
        print("---")
    assert notifications[0]["body"] == (
        "Subclass 189: visa application fee changed AUD $4,910 → AUD $6,135 (up AUD $1,225)."
        "\nSource: https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/skilled-independent-189"
    )
    assert notifications[1]["body"] == (
        "Subclass 189: minimum points changed 65 → 70."
        "\nSource: https://immi.homeaffairs.gov.au/visas/working-in-australia/skillselect"
    )
    assert notifications[2]["body"] == (
        "Subclass 189 (Points-tested stream): 50% processing time changed 61 days → 90 days."
        "\nSource: https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-processing-times/global-visa-processing-times"
    )
    # The source link is also carried as its own payload field, per dataset.
    assert notifications[0]["source_url"] == (
        "https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/skilled-independent-189"
    )
    assert notifications[1]["source_url"] == (
        "https://immi.homeaffairs.gov.au/visas/working-in-australia/skillselect"
    )
    assert notifications[2]["source_url"] == (
        "https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-processing-times/global-visa-processing-times"
    )
    for change, notification in zip(
        fee_changes + point_changes + pt_changes, notifications
    ):
        assert change.source_url == notification["source_url"]
    print("ALL CHECKS PASSED")
    return notifications


if __name__ == "__main__":
    run_all()
