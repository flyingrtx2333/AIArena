import SwiftUI

struct CouncilRoom: View {
  let room: Field
  var body: some View {
    let state = room["state"]
    let seats = room["seats"]
    let faces = RoomFaces(seats)
    let me = room["me"].text
    let selfCard = state["players"][me]
    let speaker = state["speaker"].text
    let day = state["day"].int
    VStack(alignment: .leading, spacing: 12) {
      HStack {
        Text(tr("我的身份", "My role")).font(.caption).foregroundStyle(Color.dim)
        Text(gameText(selfCard["role_name"].text)).bold().foregroundStyle(Color.sand)
          .accessibilityIdentifier("room-role")
        Spacer()
        Text(tr("第 \(day) 天", "Day \(day)") + " · " + gameText(state["label"].text)).font(
          .subheadline)
      }
      if state["potions"].exists {
        HStack {
          ForEach(["heal", "poison"], id: \.self) { key in
            Label(
              key == "heal" ? tr("解药", "Antidote") : tr("毒药", "Poison"),
              systemImage: state["potions"][key].flag ? "flask.fill" : "flask"
            )
            .foregroundStyle(state["potions"][key].flag ? Color.ice : Color.dim)
          }
        }.font(.caption)
      }
      LazyVGrid(columns: [GridItem(.adaptive(minimum: 124), spacing: 8)], spacing: 8) {
        ForEach(seats.keys, id: \.self) { key in
          let p = state["players"][key]
          let speaking = speaker == key
          let alive = p["alive"].flag
          HStack(spacing: 6) {
            faces.face(key, size: 30)
            VStack(alignment: .leading, spacing: 4) {
              Text(key + " · " + seats[key]["name"].text).font(.subheadline.bold()).lineLimit(1)
                .minimumScaleFactor(0.7)
              HStack(spacing: 4) {
                if key == me { Text(tr("我", "Me")).foregroundStyle(Color.ice) }
                if state["sheriff"].text == key {
                  Image(systemName: "star.fill").foregroundStyle(Color.sand)
                }
                Text(gameText(p["role_name"].text))
                Text(
                  !alive ? tr("出局", "Out") : speaking ? tr("发言中", "Speaking") : tr("存活", "Alive"))
              }.font(.caption2).foregroundStyle(speaking ? Color.sand : Color.dim)
            }
            Spacer(minLength: 0)
          }.padding(10).background(
            speaking ? Color.sand.opacity(0.16) : Color.panel,
            in: RoundedRectangle(cornerRadius: 12)
          )
          .opacity(alive ? 1 : 0.65)
        }
      }
      if room["recovering"].flag {
        Label(tr("正在恢复对局", "Reconnecting players"), systemImage: "arrow.clockwise").font(.caption)
      }
    }
  }
}
