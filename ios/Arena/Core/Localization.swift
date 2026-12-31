import Foundation

enum ArenaLanguage {
  static func code(for identifier: String) -> String {
    let language = Locale.Language(identifier: identifier)
    guard language.languageCode?.identifier == "zh" else { return "en" }
    return language.script?.identifier == "Hant" ? "zh-Hant" : "zh-Hans"
  }

  static let code = code(for: Locale.preferredLanguages.first ?? "en")
  static let isEnglish = code == "en"
  static let isTraditional = code == "zh-Hant"

  // These are UI phrases only. Never use the conversion to write back a
  // nickname, a move, an identifier or text composed by the player.
  private static let taiwan = [
    ("退出登录", "登出"), ("注销账号", "刪除帳號"), ("登录", "登入"), ("账号", "帳號"),
    ("账户", "帳戶"), ("邮箱", "電子信箱"), ("邮件", "郵件"), ("验证码", "驗證碼"),
    ("密码", "密碼"), ("隐私", "隱私"), ("网络", "網路"), ("加载", "載入"),
    ("视频", "影片"), ("默认", "預設"), ("设置", "設定"), ("屏蔽", "封鎖"),
    ("昵称", "暱稱"), ("头像", "頭像"), ("信息", "資訊"), ("回复", "回覆"),
    ("保存", "儲存"), ("删除", "刪除"), ("服务器", "伺服器"), ("搜索", "搜尋"),
    ("数据", "資料"), ("刷新", "重新整理"), ("链接", "連結"), ("复制", "複製"),
    ("点击", "點選"), ("确认", "確認"), ("软件", "軟體"), ("当前", "目前"),
    ("重试", "重試"), ("消息", "訊息"), ("发送", "傳送"),
    ("实录", "實錄"), ("观战", "觀戰"),
  ]

  private static let phrases: NSCache<NSString, NSString> = {
    let cache = NSCache<NSString, NSString>()
    cache.countLimit = 1800
    return cache
  }()

  static func traditional(_ source: String) -> String {
    guard source.utf8.contains(where: { $0 > 127 }) else { return source }
    let key = source as NSString
    if let text = phrases.object(forKey: key) { return text as String }
    var text = source
    for (from, to) in taiwan where text.contains(from) {
      text = text.replacingOccurrences(of: from, with: to)
    }
    text = text.applyingTransform(StringTransform("Hans-Hant"), reverse: false) ?? text
    if source.utf8.count < 350 { phrases.setObject(text as NSString, forKey: key) }
    return text
  }

  static func searchKey(_ source: String) -> String {
    let folded = source.lowercased()
    guard folded.utf8.contains(where: { $0 > 127 }) else { return folded }
    return folded.applyingTransform(StringTransform("Hant-Hans"), reverse: false) ?? folded
  }
}

func tr(_ chinese: String, _ english: String) -> String {
  if ArenaLanguage.isEnglish { return english }
  return ArenaLanguage.isTraditional ? ArenaLanguage.traditional(chinese) : chinese
}
