import SwiftUI

struct StandingHeader: View {
  let title: String
  var body: some View {
    HStack {
      Text(title).accessibilityAddTraits(.isHeader)
      Spacer()
      Text(tr("胜率", "Win rate")).padding(.trailing, 21)
    }
    .font(.caption.bold()).foregroundStyle(Color.dim)
    .frame(minHeight: 32)
  }
}

struct StandingRow: View {
  let rank: Int
  let model: String
  let wins: Int
  let played: Int
  @Environment(\.dynamicTypeSize) private var size

  private var medal: Color? {
    switch rank {
    case 1: .sand
    case 2: Color(rgb: 0xc8d7ee)
    case 3: Color(rgb: 0xf2ac8a)
    default: nil
    }
  }

  private var name: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(Hub.label(model)).font(.subheadline.weight(.semibold))
        .fixedSize(horizontal: false, vertical: true)
      Text(tr("\(wins) 胜 · \(played) 场", "\(wins) won · \(played) played"))
        .font(.caption.monospacedDigit()).foregroundStyle(Color.dim)
    }.multilineTextAlignment(.leading)
  }

  private var rate: some View {
    let value = played > 0 ? Double(wins) / Double(played) : 0
    return VStack(alignment: .trailing, spacing: 6) {
      Text(value, format: .percent.precision(.fractionLength(0)))
        .font(.headline.monospacedDigit()).fixedSize()
      ProgressView(value: value).tint(medal ?? Color.ice).accessibilityHidden(true)
    }.frame(width: size.isAccessibilitySize ? nil : 68)
  }

  var body: some View {
    HStack(spacing: 10) {
      Text(String(rank)).font(.system(.subheadline, design: .rounded, weight: .semibold).monospacedDigit())
        .foregroundStyle(medal ?? Color.dim)
        .frame(minWidth: 29, minHeight: 29)
        .background((medal ?? .clear).opacity(0.14), in: Circle())
        .accessibilityLabel(tr("第 \(rank) 名", "Rank \(rank)"))
      if size.isAccessibilitySize {
        VStack(alignment: .leading) { name; rate }
      } else {
        ParticipantFace(model: model, size: 40)
        name
        Spacer(minLength: 0)
        rate
      }
      Image(systemName: "chevron.right").font(.caption2.bold())
        .foregroundStyle(Color.slate).accessibilityHidden(true)
    }
    .padding(.vertical, 11).frame(maxWidth: .infinity, minHeight: 74)
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
    .accessibilityHint(tr("查看该模型的对局", "View matches for this model"))
  }
}
