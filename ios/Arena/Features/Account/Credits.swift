import SwiftUI

enum ArenaCredits {
  static func amount(_ value: Int) -> String {
    tr("\(value) 积分", "\(value) credits")
  }

  static func number(_ n: Double) -> String {
    if n != 0 && abs(n) < 0.01 { return n < 0 ? "−<0.01" : "<0.01" }
    return n.formatted(.number.grouping(.never).precision(.fractionLength(0...2)))
  }

  static func amount(_ value: Double) -> String {
    number(value) + tr(" 积分", " credits")
  }

  static func held(_ wallet: Field) -> String? {
    let value = wallet["frozen"].double
    return value > 0 ? tr("冻结 ", "Held ") + number(value) : nil
  }

  static func rate(_ field: Field) -> String { number(field.double / 100) + "×" }

  static func offerLabel(_ offer: Field) -> String {
    let pro = offer["pro"].flag ? "Pro" : ""
    guard offer["rate"].exists, offer["rate"].double == 0 else { return pro }
    return (pro.isEmpty ? "" : "Pro · ") + tr("暂不扣积分", "No credit charge")
  }

  static func start(_ title: String, _ room: Field) -> String {
    if room["credit"]["noCharge"].flag { return title + tr(" · 暂不扣积分", " · No credit charge") }
    let points = room["credit"]["points"].int
    if room["credit"]["metered"].flag && points > 0 {
      let credit = room["credit"]
      if requiresTrial(room) || (credit["trial"].double > 0 && credit["gift"].double == 0) {
        return title + tr(" · 使用 Pro 试用积分", " · Uses Pro trial credits")
      }
      if credit["trial"].double > 0 {
        // Basic models draw from free credits first and may also use trial credits.
        return title + tr(" · 使用积分", " · Uses credits")
      }
      return title + tr(" · 使用免费积分", " · Uses free credits")
    }
    return points > 0 ? title + " · " + amount(points) : title
  }

  static func requiresTrial(_ room: Field) -> Bool {
    room["models"].keys.contains { room["offers"][room["models"][$0].text]["pro"].flag }
  }

  static func startRequirement(_ credit: Field) -> String? {
    let error = credit["error"].text
    if !error.isEmpty {
      if error == "余额满 1 积分可开局", credit["reward"].double >= 1 {
        return tr("开局至少需要 1 积分，请先领取免费积分。", "Claim free credits to start. You need at least 1 credit.")
      }
      return memberMessage(error)
    }
    if credit["metered"].flag && credit["points"].int > 0 {
      return tr("开局至少需要 1 积分", "1 credit minimum to start")
    }
    return nil
  }

  static func ending(_ room: Field, fallback: String) -> String {
    if room["phase"].text == "playing", room["usageCredit"].exists {
      let spent = amount(room["usageCredit"]["spent"].double)
      return tr("本局已消耗 \(spent)，结束后不退回。确定结束？", "\(spent) used. End without refund?")
    }
    guard room["phase"].text == "playing", room["heldPoints"].int > 0 else { return fallback }
    let key = room["refundable"].flag && room["refundPoints"].exists ? "refundPoints" : "heldPoints"
    let amount = amount(room[key].int)
    return room["refundable"].flag
      ? tr("结束故障对局并退回 \(amount)？", "End this interrupted match and refund \(amount)?")
      : tr("主动结束将扣除 \(amount)，继续？", "Ending now costs \(amount). Continue?")
  }

  static func entry(_ row: Field) -> String {
    let title: String
    switch row["kind"].text {
    case "welcome": title = tr("新人领取", "Welcome")
    case "weekly": title = tr("每周补充", "Weekly refill")
    case "usage": title = tr("模型用量", "Model usage")
    case "hold": title = tr("开局冻结", "Reserved")
    case "settle": title = tr("已结算", "Settled")
    case "refund": title = tr("故障退回", "Refund")
    case "grant": title = tr("Pro 试用", "Pro trial")
    case "revoke": title = tr("取消试用", "Trial cancelled")
    default: title = tr("试用到期", "Trial expired")
    }
    switch row["game"].text {
    case "mafia": return Game.mafia.title + " · " + title
    case "junqi": return Game.junqi.title + " · " + title
    default: return title
    }
  }
}

struct LiveRoomCredits: View {
  let meter: Field
  let claim: () -> Void

  var body: some View {
    if meter.exists {
      HStack(spacing: 12) {
        Label(tr("余额 ", "Balance ") + ArenaCredits.number(meter["balance"].double),
              systemImage: "circle.hexagongrid.fill")
          .foregroundStyle(meter["low"].flag ? Color.orange : Color.sand)
        Text(tr("本局 ", "Used ") + ArenaCredits.amount(meter["spent"].double))
        Spacer(minLength: 0)
        if meter["reward"].double > 0 {
          Button(tr("领取", "Claim"), action: claim).foregroundStyle(Color.mint)
        } else if meter["low"].flag {
          Text(tr("余额不足 5 分", "Low balance")).foregroundStyle(Color.orange)
        }
      }.font(.caption.weight(.medium)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.75)
        .padding(.horizontal, 14).frame(minHeight: 30).background(.ultraThinMaterial)
        .accessibilityIdentifier("live-credits")
    }
  }
}

struct RoomCreditLine: View {
  let credit: Field
  let claim: () -> Void
  var body: some View {
    if credit.exists {
      VStack(alignment: .leading, spacing: 4) {
        HStack {
          Label(tr("余额 ", "Balance ") + ArenaCredits.number(credit["balance"].double),
                systemImage: "circle.hexagongrid.fill")
          Spacer()
          if credit["reward"].double > 0 {
            Button(tr("免费领取", "Claim free") + " +\(ArenaCredits.number(credit["reward"].double))", action: claim)
              .buttonStyle(.bordered).tint(Color.sand).accessibilityIdentifier("room-claim")
          } else if !credit["metered"].flag, credit["error"].text.isEmpty, credit["points"].int > 0 {
            Text(tr("开局后 ", "After start ") + String(credit["balance"].int - credit["points"].int))
          }
        }
        if credit["pro"].flag {
          let gift = ArenaCredits.number(credit["gift"].double)
          let trial = ArenaCredits.number(credit["trial"].double)
          Text(tr("免费 \(gift) · Pro 试用 \(trial)", "Free \(gift) · Pro trial \(trial)"))
            .font(.caption).foregroundStyle(Color.dim)
        }
        if let requirement = ArenaCredits.startRequirement(credit) {
          Text(requirement).font(.footnote).foregroundStyle(credit["error"].text.isEmpty ? Color.dim : Color.orange)
        }
      }.font(.subheadline.weight(.medium)).monospacedDigit().foregroundStyle(Color.sand)
    }
  }
}

struct CreditWallet: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let account: PlayerAccount
  @State private var wallet = Field()
  @State private var entries: [Field] = []
  @State private var more = false
  @State private var busy = false
  @State private var error = ""
  @State private var expanded = false

  private func load(_ operation: String = "read", before: Int = 0) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    error = ""
    do {
      let data = try await account.post("member/credits", ["operation": operation, "before": before])
      wallet = data
      entries = (before == 0 ? [] : entries) + data["entries"].rows
      more = data["more"].flag
      if operation == "claim" { expanded = true }
    } catch { self.error = error.localizedDescription }
  }

  private var summary: some View {
    VStack(alignment: .leading, spacing: 7) {
      HStack(spacing: 8) {
        Text(tr("可用积分", "Available credits"))
          .font(.subheadline.weight(.medium)).foregroundStyle(Color.dim)
        if wallet["pro"].flag { Text("Pro").font(.footnote.bold()).foregroundStyle(Color.sand) }
        Spacer(minLength: 4)
        Group {
          if busy { ProgressView().controlSize(.small) }
          else {
            Button { Task { await load() } } label: {
              Image(systemName: "arrow.clockwise").font(.body)
                .frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain).foregroundStyle(Color.dim)
            .accessibilityLabel(tr("刷新积分", "Refresh credits"))
          }
        }.frame(width: 44, height: 44).padding(.trailing, -12)
      }
      if wallet.exists {
        Text(ArenaCredits.number(wallet["balance"].double))
          .font(.system(.largeTitle, design: .rounded, weight: .semibold))
          .lineLimit(1).minimumScaleFactor(0.65)
          .contentTransition(.numericText())
          .padding(.top, -10)
        let gift = ArenaCredits.number(wallet["gift"].double)
        let trial = ArenaCredits.number(wallet["trial"].double)
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
          : AnyLayout(HStackLayout(spacing: 16))
        layout {
          breakdown(tr("免费", "Free"), gift, .ice)
          breakdown(tr("Pro 试用", "Pro trial"), trial, Color(rgb: 0xb5a4ff))
        }
        if let held = ArenaCredits.held(wallet) {
          Label(held, systemImage: "lock.fill").font(.subheadline)
            .foregroundStyle(Color.sand).accessibilityIdentifier("wallet-held")
        }
        if wallet["pro"].flag {
          Text(tr("试用至 ", "Trial ends ") + Date(timeIntervalSince1970: wallet["until"].double)
            .formatted(date: .numeric, time: .shortened))
            .font(.footnote).foregroundStyle(Color.dim)
        }
      }
      if !error.isEmpty { Text(error).font(.callout).foregroundStyle(.orange) }
    }
  }

  private func breakdown(_ name: String, _ value: String, _ tint: Color) -> some View {
    HStack(spacing: 6) {
      Circle().fill(tint).frame(width: 6, height: 6)
      Text(name).foregroundStyle(Color.dim)
      Text(value).fontWeight(.medium)
    }.font(.subheadline).accessibilityElement(children: .combine)
  }

  private var offer: some View {
    VStack(alignment: .leading, spacing: 10) {
      if wallet["reward"].double > 0 {
        let label = wallet["welcome"].flag ? tr("领取新人积分", "Claim welcome credits") : tr("领取每周补充", "Claim weekly refill")
        let amount = "+" + ArenaCredits.number(wallet["reward"].double)
        Button { Task { await load("claim") } } label: {
          HStack(spacing: 9) {
            Image(systemName: "gift").accessibilityHidden(true)
            ViewThatFits(in: .horizontal) {
              Text(label).fixedSize(horizontal: true, vertical: false)
              Text(wallet["welcome"].flag ? tr("领取新人奖励", "Claim bonus") : tr("每周补充", "Refill"))
            }
            Spacer(minLength: 0)
            Text(amount).fontWeight(.bold).layoutPriority(1)
          }
          .font(.callout.weight(.semibold))
          .foregroundStyle(Color(rgb: 0x071a22))
          .padding(.horizontal, 15).padding(.vertical, 11).frame(minHeight: 46)
          .background(Color.ice, in: RoundedRectangle(cornerRadius: 13))
        }
        .buttonStyle(.plain).accessibilityIdentifier("wallet-claim")
        .accessibilityLabel(label + " " + amount)
      }
      let weekly = wallet["weekly"].exists ? wallet["weekly"].int : 150
      Text(weekly > 0
        ? tr("赠分仅限基础模型，每周一可补至 \(weekly) 分", "Free credits cover basic models. Refill to \(weekly) on Mondays.")
        : tr("赠分仅限基础模型，每周补分已暂停", "Free credits cover basic models. Weekly refills are paused."))
        .font(.footnote).foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
    }
  }

  private var activity: some View {
    VStack(spacing: 0) {
      Divider()
      Button {
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.18)) { expanded.toggle() }
      } label: {
        HStack(spacing: 10) {
          Image(systemName: "clock.arrow.circlepath").foregroundStyle(Color.dim)
          Text(tr("积分明细", "Activity"))
          Spacer()
          Image(systemName: expanded ? "chevron.up" : "chevron.down")
            .font(.footnote.weight(.semibold)).foregroundStyle(Color.dim)
        }.font(.callout).padding(.vertical, 10).frame(minHeight: 50).contentShape(Rectangle())
      }
      .buttonStyle(.plain).accessibilityIdentifier("wallet-activity")
      .accessibilityValue(expanded ? tr("已展开", "Expanded") : tr("已收起", "Collapsed"))
      if expanded {
        ForEach(entries, id: \.sequence) { row in
          let delta = row["amount"].double
          HStack {
            VStack(alignment: .leading, spacing: 4) {
              Text(ArenaCredits.entry(row))
              Text(Date(timeIntervalSince1970: row["stamp"].double), format: .dateTime.month().day().hour().minute())
                .font(.caption).foregroundStyle(Color.dim)
            }
            Spacer()
            Text(delta == 0 ? "—" : (delta > 0 ? "+" : "") + ArenaCredits.number(delta))
              .foregroundStyle(delta > 0 ? Color.mint : Color.primary)
          }.font(.subheadline).padding(.vertical, 9).accessibilityElement(children: .combine)
        }
        if entries.isEmpty { Text(tr("暂无记录", "No activity")).foregroundStyle(Color.dim).padding(.bottom, 12) }
        if more {
          Button { Task { await load(before: entries.last?.sequence ?? 0) } } label: {
            Text(tr("更早记录", "Older activity")).font(.subheadline).frame(minHeight: 44)
          }.accessibilityIdentifier("wallet-more")
        }
      }
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      summary
      if wallet.exists {
        offer
        activity
      }
    }
    .monospacedDigit().padding(.horizontal, 18).padding(.top, 7)
    .padding(.bottom, !wallet.exists || expanded ? 12 : 0)
    .background {
      GeometryReader { size in
        if typeSize <= .large && size.size.width >= 336 {
          CreditArtwork().frame(width: 172, height: 125)
            .padding(.trailing, 12).frame(maxWidth: .infinity, alignment: .trailing)
        }
      }
    }
    .background(LinearGradient(colors: [Color(rgb: 0x18343c), Color.panel],
                               startPoint: .topTrailing, endPoint: .bottom))
    .clipShape(RoundedRectangle(cornerRadius: 20))
    .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(.white.opacity(0.07)))
    .disabled(busy).task(id: account.ref) { await load() }
  }
}

// A stack of fine elliptical contours echoes the four-point star in the app mark.
private struct CreditArtwork: View {
  var body: some View {
    Canvas { context, size in
      context.translateBy(x: size.width * 0.57, y: size.height * 0.46)
      context.rotate(by: .degrees(-22))
      let ink = GraphicsContext.Shading.linearGradient(
        Gradient(colors: [Color.ice.opacity(0.12), Color.ice.opacity(0.46), Color.indigo.opacity(0.28)]),
        startPoint: CGPoint(x: -55, y: -16), endPoint: CGPoint(x: 55, y: 15))
      for index in 0..<9 {
        let offset = CGFloat(index) * 3.6
        var arc = Path()
        arc.addRelativeArc(center: CGPoint(x: 0, y: offset), radius: 51, startAngle: .zero,
                           delta: .degrees(index == 0 ? 360 : 180), transform: CGAffineTransform(scaleX: 1, y: 0.61))
        context.stroke(arc, with: ink, lineWidth: 0.85)
      }
      context.stroke(Path(ellipseIn: CGRect(x: -43, y: -25, width: 86, height: 50)), with: ink, lineWidth: 0.85)
      context.scaleBy(x: 1, y: 0.65)
      var star = Path()
      star.move(to: CGPoint(x: 0, y: -29))
      for point in [CGPoint(x: 27, y: 0), CGPoint(x: 0, y: 29), CGPoint(x: -27, y: 0), CGPoint(x: 0, y: -29)] {
        star.addQuadCurve(to: point, control: .zero)
      }
      context.fill(star, with: ink)
    }
    .allowsHitTesting(false).accessibilityHidden(true)
  }
}

private extension Field {
  var sequence: Int { self["seq"].int }
}

// A response belongs only to the submitted filters. A failed refresh must
// leave no actionable users, even when the same search is repeated.
struct CreditResults<Filter: Equatable> {
  private var submitted: Filter?
  private(set) var data = Field()
  mutating func clear() { self = Self() }
  mutating func receive(_ response: Field, for filter: Filter) {
    submitted = filter
    data = response
  }
  func matching(_ filter: Filter) -> Field { submitted == filter ? data : Field() }
}

extension CreditResults where Filter == String {
  func canUpdate(_ user: Field, for query: String) -> Bool {
    let id = user["id"].text
    return !id.isEmpty && user["credit"].exists && matching(query)["users"].rows.contains {
      $0["id"].text == id && $0["credit"].exists && $0["credit"]["pro"].flag == user["credit"]["pro"].flag
    }
  }
}

struct CreditAdmin: View {
  let account: PlayerAccount
  @Environment(\.dismiss) private var dismiss
  @State private var results = CreditResults<String>()
  @State private var query = ""
  private var list: Field { results.matching(query) }
  @State private var pending = Field()
  @State private var confirming = false
  @State private var busy = false
  @State private var error = ""

  private func load(_ page: Int, update: Field = Field()) async {
    guard !busy else { return }
    guard !update.exists || results.canUpdate(update, for: query) else { return }
    let submitted = query
    busy = true
    defer { busy = false }
    error = ""
    results.clear()
    pending = Field()
    var applied = false
    do {
      if update.exists {
        _ = try await account.post("member/credits", [
          "operation": update["credit"]["pro"].flag ? "revoke" : "grant", "id": update["id"].text,
        ])
        applied = true
      }
      let response = try await account.post("member/users", ["query": submitted, "page": page])
      if query == submitted { results.receive(response, for: submitted) }
    } catch {
      self.error = applied
        ? tr("操作已生效，列表刷新失败，请重新搜索", "Change saved. Search again to refresh the list.")
        : error.localizedDescription
    }
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 14) {
        NavigationLink {
          CreditReport(account: account)
        } label: {
          Label(tr("经营看板", "Business dashboard"), systemImage: "chart.bar")
          Spacer()
          Image(systemName: "chevron.right")
        }.accessibilityIdentifier("credit-report")
        Divider()
        if !error.isEmpty { Text(error).foregroundStyle(.orange) }
        HStack {
          Image(systemName: "magnifyingglass").foregroundStyle(Color.dim)
          TextField(tr("昵称或邮箱", "Name or email"), text: $query)
            .textInputAutocapitalization(.never).autocorrectionDisabled()
            .onChange(of: query) {
              results.clear()
              confirming = false
              pending = Field()
              error = ""
            }
            .onSubmit { Task { await load(1) } }
          Button(tr("搜索", "Search")) { Task { await load(1) } }
        }.padding(12).plate(12)
        ForEach(list["users"].rows.indices, id: \.self) { i in
          let user = list["users"][i]
          let pro = user["credit"]["pro"].flag
          HStack(spacing: 12) {
            PlayerFace(avatar: user["avatar"].text, size: 44, initials: user["name"].text)
              .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 5) {
              Text(user["name"].text).font(.headline)
              Text(user["email"].text).lineLimit(1).font(.caption).foregroundStyle(Color.dim)
              Text(ArenaCredits.amount(user["credit"]["balance"].double)).font(.caption)
            }
            Spacer()
            Button(pro ? tr("取消试用", "Revoke") : tr("赠送 Pro", "Grant Pro")) {
              pending = user
              confirming = true
            }.buttonStyle(.bordered).disabled(!results.canUpdate(user, for: query))
          }.padding(.vertical, 8)
          Divider()
        }
        if list.exists && list["users"].rows.isEmpty {
          ContentUnavailableView(tr("没有匹配的用户", "No matching users"), systemImage: "person.crop.circle.badge.questionmark")
        } else if list["found"].int > list["size"].int {
          let page = list["page"].int
          HStack {
            Button(tr("上一页", "Previous")) { Task { await load(page - 1) } }.disabled(page < 2)
            Spacer()
            Button(tr("下一页", "Next")) { Task { await load(page + 1) } }.disabled(page * list["size"].int >= list["found"].int)
          }
        }
      }.padding().disabled(busy)
    }
    .arenaForm()
      .navigationTitle(tr("积分管理", "Credit management"))
    .arenaSwipeBack { dismiss() }
    .overlay { if busy { ProgressView() } }
    .task { await load(1) }
    .confirmationDialog(pending["name"].text + " · " + pending["email"].text, isPresented: $confirming, titleVisibility: .visible) {
      Button(pending["credit"]["pro"].flag ? tr("取消试用并收回剩余试用积分", "Revoke trial and unused credits")
        : tr("赠送 30 天 Pro 和 3000 试用积分", "Grant 30 days of Pro and 3,000 credits")) {
        let user = pending
        guard user.exists else { return }
        Task { await load(list["page"].int, update: user) }
      }
    }
  }
}
