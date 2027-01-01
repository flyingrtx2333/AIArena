import XCTest

@testable import AIArena

@MainActor final class FlagLocalizationTests: XCTestCase {
  func testGeneralOnlyLabelsRecordedPolicyMoves() {
    for version in ["1.0", "1.2", "1.3", "1.4", "1.5", "1.6", "2.10.3"] {
      let label = tr("军长 " + version, "General " + version)
      XCTAssertEqual(FlagText.policyLabel("军长" + version), label)
      let reason = "北军军长" + version + " 暂不可用，棋局已保留"
      XCTAssertEqual(FlagText.pause(reason), tr(reason, "North · " + label + " is unavailable. Your game was saved."))
    }
    for effort in ["", "local", "medium", "forced"] {
      XCTAssertNil(FlagText.policyLabel(effort))
    }
  }

  func testCurrentAndRecordedEnginesStaySeparate() {
    let server = FlagEngines(Field(["decisionEngine": "General 1.6", "layoutEngine": "X3"]))
    let practice = FlagEngines(Field([
      "decisionEngine": "军长1.5", "layoutEngines": ["B": "X2", "C": "X2", "D": "X2"],
    ]))
    XCTAssertEqual(practice.layout, "X2")
    XCTAssertEqual(practice.title(room: false, server: server), tr("军长 1.5", "General 1.5"))
    XCTAssertEqual(FlagEngines().title(room: true, server: server),
                   tr("X3 布阵 · 军长 1.6 走棋 · 角色聊天", "X3 deploys · General 1.6 plays · Characters chat"))
    let old = Field(["report": ["effort": "军长1.4"]])
    XCTAssertEqual(FlagText.policyLabel(old["report"]["effort"].text), tr("军长 1.4", "General 1.4"))
    XCTAssertNil(FlagText.policyLabel(old["missing"]["effort"].text))
    XCTAssertEqual(FlagText.policyLabel("軍長 1.6"), tr("军长 1.6", "General 1.6"))
    XCTAssertEqual(FlagText.policyLabel("General 1.6"), tr("军长 1.6", "General 1.6"))
  }

  func testUnverifiedEngineNamesNeverBecomeVersionLabels() {
    for invalid in ["", "1.6", "General", "General 1.", "军长1.6beta", "军长1.6\n假的", "军长-1.5", "军长１.５"] {
      let e = FlagEngines(Field(["decisionEngine": invalid, "layoutEngine": "X2 · text"]))
      XCTAssertEqual(e.title(room: false, server: FlagEngines()), "AI")
      XCTAssertNil(e.layout)
      XCTAssertNil(FlagText.policyLabel(invalid))
    }
    XCTAssertEqual(FlagEngines(Field(["decisionEngine": 1.5])), FlagEngines())
    XCTAssertNil(FlagEngines(Field(["layoutEngines": ["A": "X1", "C": "X2"]])).layout)
  }

  func testEngineRefreshCoalescesAndReusesStatus() async throws {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [EngineStatusStub.self]
    let service = MatchService(configuration: config)
    let t = ContinuousClock.now
    async let a = service.junqiEngines(now: t)
    async let b = service.junqiEngines(now: t)
    let pair = await [a, b]
    XCTAssertEqual(pair.map(\.decision), ["1.4", "1.4"])
    let cached = await service.junqiEngines(now: t + .seconds(20))
    XCTAssertEqual(cached.decision, "1.4")
    _ = try await service.read(.junqi, "status")
    let current = await service.junqiEngines()
    XCTAssertEqual(current.decision, "1.5")
    XCTAssertEqual(current.layout, "X2")
    let upgraded = await service.junqiEngines(now: t + .seconds(100))
    XCTAssertEqual(upgraded.decision, "1.6")
    XCTAssertEqual(upgraded.layout, "X3")
    let offline = await service.junqiEngines(now: t + .seconds(200))
    XCTAssertEqual(offline, upgraded)
    let missing = await service.junqiEngines(now: t + .seconds(300))
    XCTAssertEqual(missing, FlagEngines())
    let cold = await MatchService(configuration: config).junqiEngines()
    XCTAssertEqual(cold, FlagEngines())
  }

  func testTileSymbolsAreUniqueAndConsistentWithPrivateNotes() {
    XCTAssertEqual(Set(FlagText.symbols.keys), Set(FlagNote.options))
    XCTAssertEqual(Set(FlagText.symbols.values).count, FlagNote.options.count)
    for rank in FlagNote.options {
      XCTAssertEqual(FlagText.tile(rank), FlagNote.symbol([rank]))
      XCTAssertEqual(FlagVision.piece("D" + rank, Field(), "A"), "D?")
    }
    XCTAssertEqual(FlagVision.name("A司令"), tr("南军司令", "South Commander"))
    XCTAssertEqual(FlagVision.location(26), tr("南本部", "South HQ"))
    XCTAssertEqual(FlagVision.location(124), tr("中央", "Center"))
    XCTAssertEqual(FlagText.result("南北联军胜 · 西军投降"), tr("南北联军胜 · 西军投降", "North & South win · West surrendered"))
    XCTAssertEqual(FlagText.outcome("攻克"), tr("攻克", "Capture"))
    let reason = "北军布阵失败，请重试布阵；西军模型已停用，请重新启用"
    XCTAssertEqual(FlagText.pause(reason), tr(reason, "North · Deployment failed. Retry deployment. / West · Model disabled"))
  }

  func testExitWarningOnlyForActivePractice() throws {
    let suite = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let library = Library(defaults: defaults)
    let s = Spectator(StageRoute(game: .junqi, practice: true), library)
    XCTAssertFalse(s.activeFlagPractice)
    s.setup = true
    s.frame = Field(["turn": 0])
    XCTAssertFalse(s.activeFlagPractice)
    s.setup = false
    XCTAssertTrue(s.activeFlagPractice)
    s.frame = Field(["turn": 1, "result": "南北联军胜"])
    XCTAssertFalse(s.activeFlagPractice)
    let replay = Spectator(StageRoute(game: .junqi), library)
    replay.frame = Field(["turn": 1])
    XCTAssertFalse(replay.activeFlagPractice)
  }
}

private final class EngineStatusStub: URLProtocol {
  private static let lock = NSLock()
  private static var index = 0

  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func stopLoading() {}
  override func startLoading() {
    let url = request.url!
    XCTAssertEqual(url.path, "/api/games/junqi/status")
    XCTAssertEqual(request.httpMethod, "GET")
    let step = Self.lock.withLock { Self.index += 1; return Self.index }
    let data: String
    switch step {
    case 1: data = #"{"decisionEngine":"军长1.4"}"#
    case 2: data = #"{"decisionEngine":"军长1.5","layoutEngine":"X2"}"#
    case 3: data = #"{"decisionEngine":"General 1.6","layoutEngine":"X3"}"#
    case 5: data = "{}"
    default:
      client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
      return
    }
    let http = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
    client?.urlProtocol(self, didReceive: http, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: Data(data.utf8))
    client?.urlProtocolDidFinishLoading(self)
  }
}
