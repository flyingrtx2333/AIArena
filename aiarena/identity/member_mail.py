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
MAIL_LABELS = {
    "login": "登录",
    "register": "注册账号",
    "password": "设置密码",
    "reset": "重置密码",
    "email": "更换邮箱",
    "test": "发信测试",
}


def verification_html(purpose, code):
    label = MAIL_LABELS[purpose]
    if purpose == "test":
        title = "邮件通道测试"
        intro = "这是一封由 AI Arena 站主发起的测试邮件，用于验证邮件服务是否正常。"
        preheader = "AI Arena 邮件服务投递测试。"
        panel = """<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td style="padding:20px;background:#eaf8fc;border:1px solid #c6e7f3;border-radius:12px;font-size:15px;font-weight:700;color:#14667c">✓ &nbsp; 邮件送达成功</td></tr></table>"""
        notice = "收到此邮件表示发信通道可用，无需回复。"
    else:
        title = label + "验证码"
        intro = f"你正在 AI Arena {label}。请在 5 分钟内输入以下验证码，完成本次操作。"
        preheader = "验证码 5 分钟内有效，仅可使用一次。"
        panel = f"""<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" bgcolor="#0d1c2c" style="padding:25px 8px 22px;border:1px solid #234761;border-radius:14px">
        <div style="font-size:11px;line-height:20px;letter-spacing:2px;color:#9fb8cb;font-weight:700">VERIFICATION CODE</div>
        <div class="digits" style="margin-top:8px;font:bold 42px/54px Menlo,Consolas,monospace;letter-spacing:8px;padding-left:8px;color:#8de9ff;white-space:nowrap">{escape(code)}</div>
        <div style="margin-top:7px;font-size:12px;line-height:21px;color:#bfd5e1">5 分钟内有效 &nbsp;·&nbsp; 仅可使用一次</div></td></tr></table>"""
        notice = "请勿向任何人透露验证码，包括网站工作人员。<br>如果不是你本人操作，请忽略此邮件。"
    template = (ROOT / "templates/mail/verification.html").read_text(encoding="utf-8")
    for key, value in {"TITLE": title, "INTRO": intro, "PREHEADER": preheader, "PANEL": panel, "NOTICE": notice}.items():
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

    def send(self, recipient, purpose, code):
        config = self.config
        msg = EmailMessage()
        label = MAIL_LABELS[purpose]
        msg["From"] = "AI Arena <" + config["sender"] + ">"
        msg["To"] = recipient
        msg["Subject"] = "AI Arena · " + label
        if purpose == "test":
            msg.set_content(
                "这是 AI Arena 站主发送的测试邮件。收到此邮件表示发信通道可用。"
            )
        else:
            msg.set_content(
                f"你正在 AI Arena {label}。\n\n验证码  {code}\n\n5 分钟内有效，请勿转发。若非本人操作，请忽略此邮件。"
            )
        msg.add_alternative(verification_html(purpose, code), subtype="html")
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
