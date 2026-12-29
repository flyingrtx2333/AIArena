import SwiftUI

struct MysteryReplay: View {
  let s: Spectator
  @State private var selected = ""
  private var state: Field { s.state }
  private var entry: Field { state["log"][0] }
  private var phase: String { state["label"].text }
  private func name(_ key: String) -> String { state["players"][key]["name"].text }
  var body: some View {
    let who = entry["seat"].text
    let target = entry["suspect"].text
    let time = s.progress
    let active = selected.isEmpty ? who : selected
    let scene = ["rail", "snow"].contains(state["script"].text) ? state["script"].text : "fog"
    ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        ZStack(alignment: .bottomLeading) {
          GeometryReader { geo in
            Artwork(name: "mystery-" + scene).scaledToFill().frame(
              width: geo.size.width, height: geo.size.height
            )
            .scaleEffect(s.directed ? 1 + 0.09 * sin(time * .pi) : 1)
            LinearGradient(
              colors: [.black.opacity(0.65), .clear, .black.opacity(0.94)], startPoint: .top,
              endPoint: .bottom)
          }
          VStack(alignment: .leading, spacing: 10) {
            Label(phase, systemImage: "magnifyingglass").font(.headline).foregroundStyle(Color.sand)
            Spacer()
            if !who.isEmpty {
              HStack {
                Text(name(who)).font(.title2.bold())
                if !target.isEmpty {
                  Image(systemName: "arrow.right")
                  Text(name(target)).foregroundStyle(.orange)
                }
                Spacer()
                if s.match != nil { ParticipantFace(model: s.model(who), size: 38) }
              }
            }
            Text(entry["text"].text).font(.callout.weight(.medium)).fixedSize(
              horizontal: false, vertical: true
            )
            .opacity(0.25 + 0.75 * ramp(time, 0, 0.14))
            if !entry["exhibit"].text.isEmpty {
              VStack(alignment: .leading, spacing: 4) {
                Label(entry["site"].text, systemImage: "paperclip").bold()
                Text(entry["exhibit"].text)
              }.font(.caption).foregroundStyle(Color(rgb: 0x412c22)).padding(10).frame(
                maxWidth: .infinity, alignment: .leading
              )
              .background(Color(rgb: 0xffebc6), in: RoundedRectangle(cornerRadius: 6))
              .rotation3DEffect(
                .degrees(-86 * (1 - ramp(time, 0.27, 0.5))), axis: (x: 0, y: 1, z: 0)
              )
              .opacity(ramp(time, 0.27, 0.45))
            }
          }.padding(16)
        }.frame(minHeight: 235).clipped().accessibilityIdentifier("mystery-scene")
        LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 3)) {
          ForEach(s.seats, id: \.self) { seat in
            let person = state["players"][seat]
            Button {
              s.playing = false
              selected = selected == seat ? "" : seat
            } label: {
              VStack(spacing: 4) {
                Text(name(seat)).font(.headline)
                Text(person["job"].text).font(.caption)
                Text(person["group"].text + " · " + person["mark"].text).font(.caption2)
              }.frame(maxWidth: .infinity).padding(.vertical, 9)
                .background(
                  seat == active ? Color.sand.opacity(0.26) : .white.opacity(0.09),
                  in: RoundedRectangle(cornerRadius: 9)
                )
                .overlay(
                  RoundedRectangle(cornerRadius: 9).stroke(seat == target ? Color.orange : .clear)
                )
                .scaleEffect(s.directed && seat == active ? 1 + 0.05 * sin(time * .pi) : 1)
            }
          }
        }.padding(.horizontal, 12)
        VStack(alignment: .leading, spacing: 10) {
          if !state["result"].text.isEmpty {
            if state["solution"].exists {
              MysterySolution(state: state, name: name)
            } else {
              Text(state["result"].text).font(.headline).foregroundStyle(Color.sand)
            }
          }
          ForEach(Array(state["ballots"].rows.enumerated()), id: \.offset) { _, ballot in
            ForEach(ballot.keys, id: \.self) { voter in
              Text(name(voter) + "   →   " + name(ballot[voter].text))
            }
          }
          ForEach(state["evidence"].keys, id: \.self) { key in
            Text(key + " · " + state["evidence"][key].text).foregroundStyle(Color.sand)
          }
          ForEach(Array(state["log"].rows.enumerated()), id: \.offset) { _, e in
            if selected.isEmpty || selected == e["seat"].text || selected == e["suspect"].text {
              Divider()
              Text(name(e["seat"].text) + "  " + e["text"].text)
            }
          }
        }.font(.subheadline).padding(.horizontal, 14)
      }
    }.onChange(of: s.position) { _, _ in selected = "" }.fontDesign(.serif)
  }
}
