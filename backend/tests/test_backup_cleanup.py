from datetime import timedelta

from app.core import backup
from app.core.timezone import now as app_now


def test_cleanup_old_backups_handles_timezone_aware_cutoff(tmp_path, monkeypatch):
    monkeypatch.setattr(backup, "_db_path", lambda: tmp_path / "oneflow.db")
    base = tmp_path / "backups"

    old_dir = base / "2020" / "01" / "01"
    old_dir.mkdir(parents=True)
    (old_dir / "oneflow.db").write_bytes(b"old")

    today = app_now()
    recent_dir = base / f"{today.year:04d}" / f"{today.month:02d}" / f"{today.day:02d}"
    recent_dir.mkdir(parents=True)
    (recent_dir / "oneflow.db").write_bytes(b"recent")

    # Must not raise "can't compare offset-naive and offset-aware datetimes".
    backup.cleanup_old_backups(retention_days=90)

    assert not old_dir.exists()
    assert not (base / "2020").exists()
    assert (recent_dir / "oneflow.db").exists()


def test_cleanup_old_backups_respects_retention_window(tmp_path, monkeypatch):
    monkeypatch.setattr(backup, "_db_path", lambda: tmp_path / "oneflow.db")
    base = tmp_path / "backups"

    within = app_now() - timedelta(days=30)
    keep_dir = base / f"{within.year:04d}" / f"{within.month:02d}" / f"{within.day:02d}"
    keep_dir.mkdir(parents=True)
    (keep_dir / "oneflow.db").write_bytes(b"keep")

    outside = app_now() - timedelta(days=120)
    drop_dir = base / f"{outside.year:04d}" / f"{outside.month:02d}" / f"{outside.day:02d}"
    drop_dir.mkdir(parents=True)
    (drop_dir / "oneflow.db").write_bytes(b"drop")

    backup.cleanup_old_backups(retention_days=90)

    assert keep_dir.exists()
    assert not drop_dir.exists()
