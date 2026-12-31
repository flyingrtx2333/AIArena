"""Independent Arena SMTP settings, kept next to the private owner store."""

import json
import os
import re
import smtplib
import ssl
import tempfile
from email.message import EmailMessage
from html import escape
from pathlib import Path

from aiarena.identity.owner import text
from aiarena.paths import ROOT

MARK_CID = "mark@arena.flyingrtx.com"


def preferred_language(header):
    """Select a supported locale only. Never interpolate a request header into mail."""
    preferred, weight = "zh-Hans", 0.0
    for part in (header or "").split(","):
        tag, _, quality = part.strip().partition(";")
        try:
            q = float(quality.strip().removeprefix("q=")) if quality else 1.0
        except ValueError:
            continue
        if not weight < q <= 1:
            continue
        language, *region = tag.lower().replace("_", "-").split("-")
        if language == "en":
            preferred = "en"
        elif language == "zh":
            traditional = "hant" in region or ("hans" not in region and {"tw", "hk", "mo"}.intersection(region))
            preferred = "zh-Hant" if traditional else "zh-Hans"
        else:
            continue
        weight = q
    return preferred


MAIL_COPY = {
    "zh-Hans": dict(
        brand="AI游戏厅", security="账号安全", code="验证码",
        login="登录或注册验证码", register="注册验证码", password="设置密码验证码",
        reset="重置密码验证码", email="更换邮箱验证码", test="邮件通道测试",
        intro="请在 AI游戏厅 输入以下验证码。", expiry="5 分钟内有效，仅可使用一次。",
        notice="请勿向任何人透露验证码，包括网站工作人员。如果不是你本人操作，请忽略此邮件。",
        footer="此邮件由系统自动发送，请勿直接回复。",
        test_intro="收到此邮件表示发信通道可用。", test_notice="这是一封测试邮件，无需操作。",
    ),
    "zh-Hant": dict(
        brand="AI遊戲廳", security="帳號安全", code="驗證碼",
        login="登入或註冊驗證碼", register="註冊驗證碼", password="設定密碼驗證碼",
        reset="重設密碼驗證碼", email="變更電子郵件驗證碼", test="郵件寄送測試",
        intro="請在 AI遊戲廳 輸入以下驗證碼。", expiry="5 分鐘內有效，僅限使用一次。",
        notice="請勿向任何人透露驗證碼，包括客服人員。若非你本人操作，請忽略這封郵件。",
        footer="此郵件由系統自動寄出，請勿直接回覆。",
        test_intro="收到這封郵件表示郵件服務運作正常。", test_notice="這是測試郵件，無需操作。",
    ),
    "en": dict(
        brand="AI Game Night", security="Account security", code="Verification code",
        login="Sign in or create an account", register="Create your account", password="Set your password",
        reset="Reset your password", email="Change your email address", test="Email delivery test",
        intro="Enter this code in AI Game Night.", expiry="Valid for 5 minutes. Use once.",
        notice="Never share this code, even with support. If you did not request it, ignore this email.",
        footer="This is an automated email. Please do not reply.",
        test_intro="Email delivery is working.", test_notice="This is a test email. No action is needed.",
    ),
}


def verification_html(purpose, code, language="zh-Hans"):
    copy = MAIL_COPY[language]
    test = purpose == "test"
    panel = "" if test else f"""<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" bgcolor="#0d1c2c" style="padding:25px 8px 22px;border:1px solid #234761;border-radius:14px">
    <div style="font-size:11px;line-height:20px;letter-spacing:2px;color:#9fb8cb;font-weight:700">{copy['code']}</div>
    <div class="digits" style="margin-top:8px;font:bold 42px/54px Menlo,Consolas,monospace;letter-spacing:8px;padding-left:8px;color:#8de9ff;white-space:nowrap">{escape(code)}</div>
    <div style="margin-top:7px;font-size:12px;line-height:21px;color:#bfd5e1">{copy['expiry']}</div></td></tr></table>"""
    template = (ROOT / "templates/mail/verification.html").read_text(encoding="utf-8")
    fields = dict(LANG=language, BRAND=copy["brand"], SECURITY=copy["security"], TITLE=copy[purpose],
                  INTRO=copy["test_intro" if test else "intro"], PREHEADER=copy["test_intro" if test else "expiry"],
                  PANEL=panel, NOTICE=copy["test_notice" if test else "notice"], FOOTER=copy["footer"])
    for key, value in fields.items():
        template = template.replace("{{" + key + "}}", value)
    return template


def address(value):
    email = text(value).strip().lower()
    local, sep, domain = email.partition("@")
    if (
        not sep
        or len(email) > 254
        or len(local) > 64
        or not re.fullmatch(r"[a-z0-9_+%'!-]+(?:\.[a-z0-9_+%'!-]+)*", local)
        or not re.fullmatch(
            r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", domain
        )
    ):
        raise ValueError("请输入有效的邮箱地址")
    return email


class Mail:
    def __init__(self, path):
        self.path = Path(path)
        self.config = {}
        if self.path.exists():
            if self.path.stat().st_mode & 0o077:
                raise ValueError("邮件配置文件权限应为 0600")
            self.config = json.loads(self.path.read_text())

    def settings(self):
        return {k: v for k, v in self.config.items() if k != "password"}

    def save(self, body):
        host = text(body.get("host")).strip().lower()
        port = body.get("port")
        user = text(body.get("user")).strip()
        password = body.get("secret")
        daily = body.get("daily")
        if (
            not re.fullmatch(r"[a-z0-9][a-z0-9.-]{0,251}[a-z0-9]", host)
            or "." not in host
            or ".." in host
        ):
            raise ValueError("请输入 SMTP 服务器域名")
        if type(port) is not int or port not in (465, 587):
            raise ValueError("请选择 465 或 587 端口")
        if not user or not user.isascii() or not user.isprintable() or len(user) > 254:
            raise ValueError("请输入 SMTP 用户名")
        if type(daily) is not int or not 1 <= daily <= 10000:
            raise ValueError("每日上限应为 1 至 10000 封")
        settings = {
            "host": host,
            "port": port,
            "user": user,
            "sender": address(body.get("sender")),
            "daily": daily,
        }
        if not password and all(
            self.config.get(k) == settings[k] for k in ("host", "port", "user")
        ):
            password = self.config.get("password")
        if (
            not isinstance(password, str)
            or not password
            or len(password) > 512
            or not password.isascii()
            or not password.isprintable()
        ):
            raise ValueError("请输入 SMTP 授权码，修改服务器或账号时需重新输入")
        settings["password"] = password
        with tempfile.NamedTemporaryFile("w", dir=self.path.parent, delete=False) as f:
            tmp = Path(f.name)
            try:
                json.dump(settings, f)
                f.flush()
                os.fsync(f.fileno())
                os.replace(tmp, self.path)
            finally:
                tmp.unlink(missing_ok=True)
        self.config = settings

    def send(self, recipient, purpose, code, language="zh-Hans"):
        config = self.config
        msg = EmailMessage()
        copy = MAIL_COPY[language]
        msg["From"] = copy["brand"] + " <" + config["sender"] + ">"
        msg["To"] = recipient
        msg["Subject"] = copy["brand"] + " · " + copy[purpose]
        if purpose == "test":
            msg.set_content(copy["test_intro"] + " " + copy["test_notice"])
        else:
            msg.set_content(
                f"{copy[purpose]}\n{copy['intro']}\n\n{copy['code']}  {code}\n\n{copy['expiry']} {copy['notice']}"
            )
        msg.add_alternative(verification_html(purpose, code, language), subtype="html")
        msg.get_payload()[-1].add_related(
            (ROOT / "ios/Arena/Assets.xcassets/Mark.imageset/Mark.png").read_bytes(),
            maintype="image", subtype="png", cid=f"<{MARK_CID}>", disposition="inline",
        )
        ctx = ssl.create_default_context()
        host, port = config["host"], config["port"]
        connection = (
            smtplib.SMTP_SSL(host, port, timeout=12, context=ctx)
            if port == 465
            else smtplib.SMTP(host, port, timeout=12)
        )
        with connection as smtp:
            if port == 587:
                smtp.starttls(context=ctx)
            smtp.login(config["user"], config["password"])
            smtp.send_message(msg)
