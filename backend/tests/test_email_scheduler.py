"""Test email scheduler integration"""


def test_check_new_emails_function_exists():
    """Test check_new_emails function exists in main module"""
    try:
        from app.main import check_new_emails
        assert callable(check_new_emails)
    except ImportError:
        # Function may not exist yet
        assert False, "check_new_emails function not found in main.py"


def test_email_check_lock_exists():
    """Test email check lock exists in main module"""
    try:
        from app.main import _email_check_lock
        assert _email_check_lock is not None
    except ImportError:
        # Lock may not exist yet
        assert False, "_email_check_lock not found in main.py"

async def test_scheduler_skips_email_check_when_imap_not_configured(monkeypatch):
    """未配置收信邮箱时不注册轮询任务，避免每 5 分钟一次报错堆栈。"""
    from app.core.config import settings
    from app.main import create_scheduler
    monkeypatch.setattr(settings, "IMAP_USER", "")
    monkeypatch.setattr(settings, "IMAP_PASSWORD", "")
    ids = {job.id for job in create_scheduler().get_jobs()}
    assert "check_new_emails" not in ids
    assert "check_reminders" in ids


async def test_scheduler_registers_email_check_when_imap_configured(monkeypatch):
    from app.core.config import settings
    from app.main import create_scheduler
    monkeypatch.setattr(settings, "IMAP_USER", "reply@example.com")
    monkeypatch.setattr(settings, "IMAP_PASSWORD", "app-password")
    ids = {job.id for job in create_scheduler().get_jobs()}
    assert "check_new_emails" in ids


def test_fetch_new_emails_quiet_when_not_configured(monkeypatch, caplog):
    from app.core.config import settings
    from app.services import email_receiver
    monkeypatch.setattr(settings, "IMAP_USER", "")
    monkeypatch.setattr(settings, "IMAP_PASSWORD", "")
    monkeypatch.setattr(email_receiver.logger, "disabled", False)
    with caplog.at_level("WARNING"):
        assert email_receiver.EmailReceiver().fetch_new_emails() == []
    assert "Traceback" not in caplog.text and not caplog.records
