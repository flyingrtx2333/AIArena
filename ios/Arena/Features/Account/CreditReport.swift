import SwiftUI

private func yuan(_ n: Double, _ digits: Int = 4) -> String {
  let scale = pow(10.0, Double(digits))
  return String(format: "¥%.*f", digits, (n * scale + 1e-9).rounded() / scale)
}

private func title(_ row: Field) -> String {
  row["game"].text == "mafia" ? tr("狼人杀", "Mafia") : tr("四国军棋", "Junqi")
}

private func total(_ row: Field) -> String {
  let known = row["calls"].int - row["missing"].int
  guard known > 0 else { return "—" }
  return (row["missing"].int > 0 || row["incomplete"].int > 0 ? "≥ " : "") + yuan(row["actual"].double + row["estimate"].double)
}

struct CreditFilter: Equatable {
  var days = 7
  var game = ""
  var code = ""
  var valid: Bool { code.isEmpty || RoomCodeRequest.valid(code) }
}

struct CreditReport: View {
  let account: PlayerAccount
  @Environment(\.dismiss) private var dismiss
  @State private var section = 0
  @State private var editing = false
  @State private var results = CreditResults<CreditFilter>()
  @State private var filter = CreditFilter()
  @FocusState private var editingCode: Bool
  private var stats: Field { results.data }
  @State private var daily = Field()
  @State private var samples = Field()
  @State private var busy = false
  @State private var error = ""

  private func load(_ page: Int = 1, history: Bool = false) async {
    guard !busy, history || section != 1 || filter.valid else { return }
    busy = true
    defer { busy = false }
    error = ""
    do {
      if history {
        samples = Field()
        samples = try await account.post("member/credits", ["operation": "samples"])
      } else {
        let submitted = section == 0 ? CreditFilter() : filter
        results.clear()
        let response = try await account.post("member/credits", [
          "operation": "summary", "days": submitted.days, "game": submitted.game,
          "page": page, "code": submitted.code,
        ])
        results.receive(response, for: submitted)
        daily = response["budget"]
      }
    } catch { self.error = error.localizedDescription }
  }

  var body: some View {
    VStack(spacing: 0) {
      Picker(tr("经营看板", "Dashboard"), selection: $section) {
        Text(tr("今日概览", "Today")).tag(0)
        Text(tr("对局明细", "Games")).tag(1)
        Text(tr("历史试算", "Compare")).tag(2).accessibilityIdentifier("credit-samples")
      }.pickerStyle(.segmented).padding(.horizontal).padding(.vertical, 8).disabled(busy)
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          if !error.isEmpty { Text(error).foregroundStyle(.orange) }
          if section == 0 && stats.exists && daily.exists {
            BudgetPanel(account: account, daily: $daily, giftLimit: stats["limit"].int)
            if stats["rules"].exists { rules.padding(16).arenaSurface() }
            rates.frame(maxWidth: .infinity, alignment: .leading).padding(16).arenaSurface()
          } else if section == 1 {
            ledger
          } else if section == 2 && samples.exists {
            history
          }
        }.padding().font(.subheadline).monospacedDigit().disabled(busy)
      }.id(section)
    }
    .background(Color.ink.ignoresSafeArea())
    .overlay { if busy { ProgressView() } }
    .navigationTitle(tr("经营看板", "Business dashboard"))
    .arenaSwipeBack { dismiss() }
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      Button { Task { await load(history: section == 2) } } label: { Image(systemName: "arrow.clockwise") }
        .accessibilityLabel(tr("刷新", "Refresh")).disabled(busy || (section == 1 && !filter.valid))
    }
    .task { await load() }
    .onChange(of: section) { _, current in
      error = ""
      if current == 2 { Task { await load(history: true) } }
      else if !stats.exists || (current == 1 && !results.matching(filter).exists) {
        Task { await load() }
      }
    }
    .sheet(isPresented: $editing) {
      CreditRuleEditor(account: account, rules: stats["rules"], pack: stats["packPoints"].int) {
        editing = false
        Task { await load() }
      }
    }
  }

  private var rules: some View {
    let r = stats["rules"]
    return VStack(alignment: .leading, spacing: 12) {
      HStack {
        Text(tr("赠分规则", "Free credits")).font(.headline)
        Spacer()
        if r.exists {
          Button { editing = true } label: {
            Label(tr("积分设置", "Settings"), systemImage: "slider.horizontal.3")
          }.accessibilityIdentifier("credit-rules-edit")
        }
      }
      if r.exists {
        LabeledContent(tr("新人首次领取", "Welcome"), value: ArenaCredits.amount(r["welcome"].int))
        LabeledContent(tr("每周一补至", "Monday balance"), value: ArenaCredits.amount(r["weekly"].int))
        LabeledContent(tr("每日赠分用量上限", "Daily usage cap"), value: ArenaCredits.amount(r["giftLimit"].int))
      }
    }
  }

  private var rates: some View {
    let unit = stats["packFen"].double / 100 / max(1, stats["packPoints"].double)
    return VStack(alignment: .leading, spacing: 12) {
      Text(tr("按用量计费", "Usage pricing")).font(.headline)
      Text(yuan(stats["packFen"].double / 100, 2) + " / " + ArenaCredits.amount(stats["packPoints"].int)
        + "  ·  " + yuan(unit, 6) + tr("/分", "/credit")).foregroundStyle(Color.ice)
      if stats["rules"]["basicRate"].exists {
        LabeledContent(tr("基础模型成本倍率", "Basic cost multiplier"), value: ArenaCredits.rate(stats["rules"]["basicRate"]))
        LabeledContent(tr("Pro 模型成本倍率", "Pro cost multiplier"), value: ArenaCredits.rate(stats["rules"]["proRate"]))
        Text(tr("满 1 分可开局，余额耗尽自动暂停", "Start with 1 credit. Play pauses at zero."))
          .font(.caption).foregroundStyle(Color.dim)
      }
    }
  }

  @ViewBuilder private var ledger: some View {
    HStack {
      Picker(tr("日期", "Period"), selection: $filter.days) {
        Text(tr("今天", "Today")).tag(1)
        Text(tr("近七日", "7 days")).tag(7)
        Text(tr("近 30 日", "30 days")).tag(30)
        Text(tr("全部", "All")).tag(0)
      }
      Picker(tr("游戏", "Game"), selection: $filter.game) {
        Text(tr("全部游戏", "All games")).tag("")
        Text(tr("狼人杀", "Mafia")).tag("mafia")
        Text(tr("四国军棋", "Junqi")).tag("junqi")
      }
    }.frame(maxWidth: .infinity, minHeight: 44).arenaSurface(13).onChange(of: filter.days) { _, _ in Task { await load() } }
      .onChange(of: filter.game) { _, _ in Task { await load() } }
    HStack {
      Image(systemName: "number").foregroundStyle(Color.dim)
      TextField(tr("六位房间号", "6-digit room code"), text: $filter.code)
        .keyboardType(.numberPad).focused($editingCode)
        .onChange(of: filter.code) { error = "" }
        .onSubmit { editingCode = false; Task { await load() } }
        .toolbar {
          ToolbarItem(placement: .keyboard) {
            Button(tr("完成", "Done")) { editingCode = false }
          }
        }
      if !filter.code.isEmpty {
        Button { filter.code = ""; Task { await load() } } label: { Image(systemName: "xmark.circle") }
      }
      Button(tr("查询", "Search")) {
        editingCode = false
        Task { await load() }
      }.disabled(!filter.valid)
    }.padding(.horizontal, 14).frame(minHeight: 48).arenaSurface(13)
    if !filter.valid {
      Text(tr("房间号须为六位数字", "Enter exactly six digits"))
        .foregroundStyle(.orange).font(.footnote).accessibilityIdentifier("credit-invalid-code")
    }
    if results.matching(filter).exists { ledgerRows }
  }

  @ViewBuilder private var ledgerRows: some View {
    if stats["games"].int > 0 {
      overview
      DisclosureGroup(tr("按模型汇总", "By model")) {
        ForEach(stats["costs"].rows.indices, id: \.self) { i in
          model(stats["costs"][i], showGame: true)
        }
      }
      Divider()
      Text(tr("逐局明细", "Game ledger")).font(.headline)
      ForEach(stats["matches"].rows, id: \.reportID) { row in
        match(row)
        Divider()
      }
      if stats["games"].int > stats["size"].int {
        let page = stats["page"].int
        HStack {
          Button(tr("上一页", "Previous")) { Task { await load(page - 1) } }.disabled(page <= 1)
          Spacer()
          Text(String(page))
          Spacer()
          Button(tr("下一页", "Next")) { Task { await load(page + 1) } }
            .disabled(page * stats["size"].int >= stats["games"].int)
        }
      }

    } else {
      ContentUnavailableView(tr("暂无积分对局", "No credit games"), systemImage: "tray")
    }
  }

  private var overview: some View {
    let priced = stats["priced"].int
    return VStack(alignment: .leading, spacing: 8) {
      LabeledContent(tr("模型成本 · \(stats["games"].int) 局", "Model cost · \(stats["games"].int) games"),
                     value: total(stats)).font(.headline)
      breakdown(stats)
      LabeledContent(tr("已结算积分折价", "Settled face value"), value: yuan(stats["face"].double, 2))
      LabeledContent(tr("公测实收", "Cash received"), value: yuan(stats["cash"].double, 2))
      if stats["calls"].int > stats["missing"].int {
        let gap = stats["cash"].double - stats["cost"].double
        LabeledContent(tr("实收减模型费", "Cash less model cost"),
                       value: (stats["incomplete"].int > 0 ? "≤ " : "") + (gap < 0 ? "−" : "") + yuan(abs(gap)))
      }
      Text(tr("结算 \(ArenaCredits.number(stats["charged"].double)) · 进行中 \(ArenaCredits.number(stats["frozen"].double)) · 退回 \(ArenaCredits.number(stats["refunds"].double))",
              "Spent \(ArenaCredits.number(stats["charged"].double)) · Active \(ArenaCredits.number(stats["frozen"].double)) · Refunded \(ArenaCredits.number(stats["refunds"].double))"))
      LabeledContent(tr("局均 / 最高 · 已计价 \(priced) 局", "Avg / max · \(priced) priced"),
                     value: priced > 0 ? yuan(stats["average"].double) + " / " + yuan(stats["peak"].double) : "—")
      LabeledContent(tr("已计价局每 100 积分模型费", "Cost per 100 credits in priced games"),
                     value: stats["costPerHundred"].exists ? yuan(stats["costPerHundred"].double) : "—")
      Text(tr("超过标价 \(stats["over"].int) 局 · 成本不完整 \(stats["incomplete"].int) 局",
              "Over face value \(stats["over"].int) · Incomplete \(stats["incomplete"].int)"))
        .foregroundStyle(stats["over"].int + stats["incomplete"].int > 0 ? Color.orange : Color.dim)
      LabeledContent(tr("退款局已知模型费", "Known refunded game cost"), value: yuan(stats["refundCost"].double))
      Text(tr("仅计模型费 · 1 USD = ", "Models only · 1 USD = ") + yuan(stats["usdCny"].double))
        .font(.caption).foregroundStyle(Color.dim)
    }
  }

  private func breakdown(_ row: Field) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(tr("实扣 ", "Billed ") + yuan(row["actual"].double) + tr(" · 估算 ", " · Estimated ") + yuan(row["estimate"].double))
      Text(tr("调用 \(row["calls"].int) · 失败 \(row["failed"].int) · 缺价或用量 \(row["missing"].int)",
              "Calls \(row["calls"].int) · Failed \(row["failed"].int) · Unpriced \(row["missing"].int)"))
    }.font(.caption).foregroundStyle(Color.dim)
  }

  private func model(_ row: Field, showGame: Bool = false) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      LabeledContent((showGame ? title(row) + " · " : "") + row["model"].text, value: total(row)).bold()
      breakdown(row)
      if row["input"].exists {
        TokenCountText(count: TokenCount([
          (tr("输入", "Input"), row["input"].int),
          (tr("缓存", "Cached"), row["cached"].exists ? row["cached"].int : nil),
          (tr("输出", "Output"), row["output"].exists ? row["output"].int : nil),
        ])).font(.caption)
        if row["noTokens"].int > 0 {
          Text(tr("缺少用量 \(row["noTokens"].int) 次", "Missing usage for \(row["noTokens"].int) calls"))
            .font(.caption).foregroundStyle(.orange)
        }
      }
    }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 6)
  }

  private func match(_ row: Field) -> some View {
    let state = row["status"].text
    let status = state == "settle" ? tr("已结算", "Settled") : state == "hold" ? tr("进行中", "Active") : tr("已退回", "Refunded")
    return DisclosureGroup {
      VStack(alignment: .leading, spacing: 8) {
        Text(tr("赠分 \(ArenaCredits.number(row["gift"].double)) · 试用 \(ArenaCredits.number(row["trial"].double)) · 退回 \(ArenaCredits.number(row["returned"].double))",
                "Free \(ArenaCredits.number(row["gift"].double)) · Trial \(ArenaCredits.number(row["trial"].double)) · Refunded \(ArenaCredits.number(row["returned"].double))") +
             tr(" · 实收 ", " · Received ") + yuan(row["cash"].double, 2))
        breakdown(row)
        if row["breakEven"].exists {
          Text(tr("覆盖模型费需 \(row["breakEven"].int) 分", "Model cost needs \(row["breakEven"].int) credits"))
        }
        ForEach(row["costs"].rows.indices, id: \.self) { i in model(row["costs"][i]) }
      }.frame(maxWidth: .infinity, alignment: .leading).padding(.top, 6)
    } label: {
      VStack(alignment: .leading, spacing: 6) {
        Text(title(row) + " #\(row["number"].int) · " + status + " · " + row["name"].text).bold()
        Text(row["code"].text + "  " + Date(timeIntervalSince1970: row["stamp"].double).formatted(date: .numeric, time: .shortened))
          .font(.caption).foregroundStyle(Color.dim)
        Text(ArenaCredits.amount(row["points"].double) + " ≈ " + yuan(row["face"].double, 2) + tr(" · 成本 ", " · Cost ") + total(row))
        if row["over"].flag { Text(tr("模型费超过标价", "Above face value")).foregroundStyle(.orange) }
        if !row["known"].flag { Text(tr("成本不完整", "Incomplete")).foregroundStyle(.orange) }
      }.foregroundStyle(.white)
    }
  }

  @ViewBuilder private var history: some View {
    Text(tr("按原局用量试算，同一模型覆盖所有 AI 席。", "Original token counts, one model for all AI seats."))
      .font(.caption).foregroundStyle(Color.dim)
    ForEach(samples["samples"].rows, id: \.reportID) { row in
      DisclosureGroup {
        Text(tr("实扣 ", "Billed ") + yuan(row["actual"].double) + tr(" · 估算 ", " · Estimated ") +
             yuan(row["estimate"].double)).font(.caption)
        Text(tr("实扣 \(row["reported"].int) 次 · 估算 \(row["estimated"].int) 次 · 缺价或用量 \(row["missing"].int) 次",
                "Reported \(row["reported"].int) · Estimated \(row["estimated"].int) · Missing \(row["missing"].int)")).font(.caption)
        if row["noTokens"].int > 0 { Text(tr("用量缺失，无法试算", "Missing token counts")).foregroundStyle(.orange) }
        ForEach(row["scenarios"].rows.indices, id: \.self) { i in
          let test = row["scenarios"][i]
          VStack(alignment: .leading, spacing: 4) {
            Text(test["model"].text)
            Text(ArenaCredits.amount(test["points"].double) + " ≈ " + yuan(test["face"].double, 2) +
                 tr(" · 模型费 ", " · Cost ") + yuan(test["cost"].double))
              .foregroundStyle(test["face"].double < test["cost"].double ? Color.orange : Color.dim)
          }.font(.caption).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 6)
        }
      } label: {
        VStack(alignment: .leading, spacing: 4) {
          Text(title(row) + " #\(row["number"].int) · \(row["ai"].int) AI · " + total(row))
          if row["missing"].int > 0 { Text(tr("成本不完整", "Incomplete")).font(.caption).foregroundStyle(.orange) }
        }.font(.subheadline.weight(.medium))
      }.padding(16).arenaSurface()
    }
    if samples["samples"].rows.isEmpty { Text(tr("暂无历史用量", "No records")).foregroundStyle(Color.dim) }
  }
}

private extension Field {
  var reportID: String { self["game"].text + String(self["number"].int) }
}

extension ArenaCredits {
  static func budgetFen(_ input: String) -> Int? {
    let amount = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard amount.wholeMatch(of: #/[0-9]{1,6}([.,][0-9]{1,2})?/#) != nil else { return nil }
    let parts = amount.split { $0 == "." || $0 == "," }
    let fraction = parts.count > 1 ? String(parts[1]) : ""
    return (Int(parts[0]) ?? 0) * 100 + (Int((fraction + "00").prefix(2)) ?? 0)
  }
}

private struct BudgetPanel: View {
  let account: PlayerAccount
  @Binding var daily: Field
  let giftLimit: Int
  @State private var draft = ""
  @State private var version: Int?
  @State private var saving = false
  @State private var error = ""

  private var limit: Double { daily["limitFen"].double / 100 }
  private var spent: Double { daily["cost"].double }
  private var stopped: Bool { daily["blocked"].flag }
  private var color: Color { stopped ? .orange : .ice }

  private func save() async {
    guard !saving, let version, let fen = ArenaCredits.budgetFen(draft) else { return }
    saving = true
    defer { saving = false }
    error = ""
    do {
      daily = try await account.post("member/credits", [
        "operation": "setBudget", "limitFen": fen, "version": version,
      ])
      self.version = nil
    } catch { self.error = error.localizedDescription }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack {
        Text(tr("今日积分局模型费", "Model spend today")).font(.headline)
        Spacer()
        Text(stopped ? tr("已熔断", "Paused") : tr("预算内", "Within budget")).foregroundStyle(color)
      }
      HStack(alignment: .firstTextBaseline) {
        Text(yuan(spent)).font(.system(.title, design: .rounded, weight: .semibold)).minimumScaleFactor(0.7)
        Text("/ " + yuan(limit, 2)).foregroundStyle(Color.dim)
        Spacer()
        if version == nil {
          Button(tr("调整预算", "Edit limit")) {
            draft = String(format: "%.2f", limit)
            version = daily["version"].int
            error = ""
          }.accessibilityIdentifier("budget-edit")
        }
      }
      ProgressView(value: limit > 0 ? min(1, spent / limit) : 1).tint(color)
      if version != nil { editor }
      HStack {
        Text(spent > limit ? tr("已超出 ", "Over by ") + yuan(spent-limit)
          : tr("剩余 ", "Left ") + yuan(daily["remaining"].double))
        Spacer()
        Text(tr("北京时间 00:00 重置", "Resets at 00:00 UTC+8")).foregroundStyle(Color.dim)
      }.font(.caption)
      Text(tr("平台实扣 ", "Billed ") + yuan(daily["actual"].double) +
           tr(" · 估算 ", " · Estimated ") + yuan(daily["estimate"].double))
        .font(.caption).foregroundStyle(Color.dim)
      if stopped {
        Text(tr("新开积分局已暂停，已开局可继续", "New credit games paused. Ongoing games continue."))
          .foregroundStyle(.orange)
      }
      if daily["missing"].int > 0 {
        Text(tr("另有 \(daily["missing"].int) 次调用缺价或用量，未计入预算",
                "\(daily["missing"].int) unpriced calls excluded")).foregroundStyle(.orange)
      }
      if daily["trend"].rows.contains(where: { $0["cost"].double > 0 || $0["missing"].int > 0 }) {
        trend.padding(.vertical, 12).padding(.horizontal, 10).arenaSurface()
      } else {
        Label(tr("近七日暂无模型费用", "No model spend in the last 7 days"), systemImage: "chart.bar")
          .foregroundStyle(Color.dim).font(.caption).padding(.vertical, 4)
      }
      Divider()
      LabeledContent(tr("今日开局", "Started today"),
        value: tr("\(daily["players"].int) 人 · \(daily["games"].int) 局 · 当前 \(daily["active"].int) 局未结算",
                  "\(daily["players"].int) hosts · \(daily["games"].int) games · \(daily["active"].int) open"))
      LabeledContent(tr("今日领取", "Claimed today"),
        value: tr("\(daily["claims"].int) 人 · \(ArenaCredits.number(daily["issued"].double)) 赠分 · Pro 发放 \(daily["trials"].int) 次",
                  "\(daily["claims"].int) users · \(ArenaCredits.number(daily["issued"].double)) credits · \(daily["trials"].int) trials"))
      LabeledContent(tr("今日赠分用量", "Free credits used"), value: "\(ArenaCredits.number(daily["gift"].double)) / \(giftLimit)")
    }.disabled(saving)
  }

  private var editor: some View {
    let fen = ArenaCredits.budgetFen(draft)
    let pause = Double(fen ?? 0) / 100 <= spent
    return VStack(alignment: .leading, spacing: 8) {
      HStack {
        Text(tr("每日 ¥", "Daily ¥"))
        TextField("50.00", text: $draft).keyboardType(.decimalPad)
          .padding(10).plate(10).accessibilityIdentifier("budget-input")
        Button(tr("取消", "Cancel")) { version = nil }
        Button(tr("保存", "Save")) { Task { await save() } }
          .disabled(fen == nil).accessibilityIdentifier("budget-save")
      }
      if fen == nil {
        Text(tr("请输入 0 至 999999.99 元，最多两位小数", "Enter 0–999999.99 with up to two decimals"))
          .foregroundStyle(.orange)
      } else if pause {
        Text(tr("保存后暂停新开积分局，已有对局可继续", "New credit games will pause. Ongoing games continue."))
          .foregroundStyle(.orange)
      } else {
        Text(tr("赠分与 Pro 试用共用。达限暂停新开积分局，已有对局可继续。",
                "Free and trial games share the limit. At the limit only new credit games pause."))
          .foregroundStyle(Color.dim)
      }
      if !error.isEmpty { Text(error).foregroundStyle(.orange) }
    }.font(.subheadline)
  }

  private var trend: some View {
    let rows = daily["trend"].rows
    let peak = max(rows.map { $0["cost"].double }.max() ?? 0, 0.0001)
    return VStack(alignment: .leading, spacing: 8) {
      Text(tr("近七日模型费（元）", "7-day model spend (CNY)")).font(.caption).foregroundStyle(Color.dim)
      ScrollView(.horizontal, showsIndicators: false) {
      HStack(alignment: .bottom, spacing: 7) {
        ForEach(rows.indices, id: \.self) { i in
          let row = rows[i]
          let n = row["cost"].double
          VStack(spacing: 4) {
            Text(n > 0 && n < 0.01 ? "<0.01" : String(format: "%.2f", n))
              .foregroundStyle(row["missing"].int > 0 ? Color.orange : Color.white)
            RoundedRectangle(cornerRadius: 3)
              .fill(Color.ice.opacity(i == rows.count - 1 ? 1 : 0.48))
              .frame(height: max(2, 76 * n / peak))
            Text(row["label"].text).foregroundStyle(Color.dim)
          }.frame(minWidth: 39, maxWidth: .infinity).font(.caption.monospacedDigit())
            .accessibilityElement(children: .combine)
        }
      }.padding(.horizontal, 2)
      }
    }.padding(.vertical, 5)
  }
}

extension ArenaCredits {
  static func ruleValue(_ input: String, field: String) -> Int? {
    if field == "packFen" || field.hasSuffix("Rate") {
      guard let fen = budgetFen(input), fen > 0 else { return nil }
      if field.hasSuffix("Rate") && fen > 10000 { return nil }
      return fen
    }
    let value = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard value.wholeMatch(of: #/[0-9]{1,8}/#) != nil, let n = Int(value),
      n <= (field == "giftLimit" ? 99999999 : 999999) else { return nil }
    return n
  }
}

private struct CreditRuleEditor: View {
  let account: PlayerAccount
  let rules: Field
  let pack: Int
  let saved: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var draft: [String:String] = [:]
  @State private var saving = false
  @State private var error = ""
  private var keys: [String] {
    ["welcome", "weekly", "giftLimit", "packFen"] + (rules["basicRate"].exists ? ["basicRate", "proRate"] : [])
  }

  private var values: [String:Int] {
    var result: [String:Int] = [:]
    for key in keys { result[key] = ArenaCredits.ruleValue(draft[key] ?? "", field: key) }
    return result
  }

  private func field(_ key: String, _ label: String) -> some View {
    LabeledContent(label) {
      TextField(label, text: Binding(get: { draft[key] ?? "" }, set: { draft[key] = $0 }))
        .keyboardType((key == "packFen" || key.hasSuffix("Rate")) ? .decimalPad : .numberPad)
        .multilineTextAlignment(.trailing).monospacedDigit()
        .foregroundStyle(values[key] == nil ? Color.orange : Color.primary)
        .accessibilityIdentifier("credit-" + key)
        .frame(maxWidth: 128)
    }
  }

  private func save() async {
    guard !saving, values.count == keys.count else { return }
    saving = true
    defer { saving = false }
    do {
      var body: [String:Any] = values
      body["operation"] = "setRules"
      body["version"] = rules["version"].int
      _ = try await account.post("member/credits", body)
      saved()
    } catch { self.error = error.localizedDescription }
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          field("welcome", tr("新人首次领取", "Welcome credits"))
          field("weekly", tr("每周一补至", "Monday balance"))
          field("giftLimit", tr("每日赠分用量上限", "Daily usage cap"))
        } header: {
          Text(tr("赠分", "Free credits"))
        } footer: {
          Text(tr("填 0 暂停对应规则。保存后保留已有余额。", "Zero disables the rule. Existing balances stay intact."))
        }
        Section {
          if rules["basicRate"].exists {
            field("basicRate", tr("基础成本倍率 ×", "Basic rate ×"))
            field("proRate", tr("Pro 成本倍率 ×", "Pro rate ×"))
          }
          field("packFen", tr("\(pack) 分折算价（元）", "CNY per \(pack) credits"))
        } footer: {
          Text(tr("倍率 0.01 至 100。按模型费用乘倍率扣分，已开局价格不变。", "Rates 0.01–100 multiply model cost. Existing games keep their rates."))
        }
        if values.count != keys.count {
          Text(tr("赠分须为非负整数，倍率 0.01 至 100，折算价大于零，最多两位小数。", "Whole credits, rates from 0.01 to 100 and a positive price. Use up to two decimals."))
            .foregroundStyle(.orange)
        }
        if !error.isEmpty { Text(error).foregroundStyle(.orange) }
      }.disabled(saving)
      .arenaForm()
      .navigationTitle(tr("积分设置", "Credit settings"))
      .arenaSwipeBack(enabled: !saving) { dismiss() }
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(tr("取消", "Cancel")) { dismiss() }.disabled(saving)
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(tr("保存", "Save")) { Task { await save() } }
            .disabled(saving || values.count != keys.count || keys.allSatisfy { values[$0] == rules[$0].int })
            .accessibilityIdentifier("credit-rules-save")
        }
      }
      .onAppear {
        for key in keys where draft[key] == nil {
          draft[key] = (key == "packFen" || key.hasSuffix("Rate")) ? String(format: "%.2f", rules[key].double/100) : String(rules[key].int)
        }
      }
    }.interactiveDismissDisabled(saving)
  }
}
