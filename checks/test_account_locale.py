"""Account locale follows the app selection. SMTP and member data stay local."""

import re
import unittest

from aiarena.identity.members import Limit
from aiarena.identity.member_mail import preferred_language, verification_html
from checks import test_members


class AccountLocaleTest(unittest.TestCase):
    def test_language_negotiation(self):
        for header, expected in [
            (None, "zh-Hans"), ("fr", "zh-Hans"), ("zh-Hans-TW", "zh-Hans"),
            ("zh-TW", "zh-Hant"), ("zh-HK,en;q=0.8", "zh-Hant"),
            ("zh;q=0.5, en-GB;q=0.9", "en"), ("en;q=0,zh-Hant", "zh-Hant"),
            ("en;q=bad, zh-MO", "zh-Hant"),
        ]:
            with self.subTest(header=header):
                self.assertEqual(preferred_language(header), expected)

    def test_signup_mail_and_initial_name(self):
        case = test_members.MembersTest()
        self.addCleanup(case.doCleanups)
        case.setUp()
        for locale, brand, title, expiry, name in [
            ("zh-Hans", "AI游戏厅", "登录或注册验证码", "5 分钟", "玩家"),
            ("zh-Hant", "AI遊戲廳", "登入或註冊驗證碼", "5 分鐘", "玩家"),
            ("en", "AI Game Night", "Sign in or create an account", "5 minutes", "Player"),
        ]:
            with self.subTest(locale=locale):
                req = case.client()
                req.headers["Accept-Language"] = locale
                email = locale.lower() + "@example.test"
                result = case.apply("code", req, purpose="login", email=email)
                mail = case.mailer.return_value.__enter__.return_value.send_message.call_args.args[0]
                self.assertIn(brand, str(mail["From"]))
                self.assertIn(brand, str(mail["Subject"]))
                self.assertIn(title, str(mail["Subject"]))
                plain = mail.get_body(preferencelist=("plain",)).get_content()
                html = mail.get_body(preferencelist=("html",)).get_content()
                self.assertIn(f'lang="{locale}"', html)
                self.assertIn(title, html)
                self.assertIn(title, plain)
                code = re.search(r"\b\d{6}\b", plain).group()
                self.assertNotIn(code, str(result))
                for content in [plain, html]:
                    self.assertIn(brand, content)
                    self.assertIn(expiry, content)
                    self.assertIn(code, content)
                    self.assertNotIn("智核竞技场", content)
                    self.assertNotIn("{{", content)
                case.apply("login", req, email=email, code=code)
                player = case.me(req)
                self.assertTrue(player["name"].startswith(name))
                self.assertLessEqual(len(player["name"]), 12)
                self.assertFalse(player["hasPassword"])
                req.headers["Accept-Language"] = "en" if locale != "en" else "zh-TW"
                with self.assertRaises(Limit) as rejected:
                    case.action("code", req, purpose="password", email=email.upper())
                self.assertGreater(rejected.exception.retry, 0)
                self.assertLessEqual(rejected.exception.retry, 60)
                self.assertEqual(case.me(req)["name"], player["name"])

    def test_password_mail(self):
        for locale, title in [("en", "Set your password"), ("zh-Hant", "設定密碼驗證碼")]:
            html = verification_html("password", "001234", locale)
            self.assertIn(title, html)
            self.assertIn("001234", html)
            self.assertNotIn("验证码", html)
