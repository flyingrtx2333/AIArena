import SwiftUI

// Hosting a room does not grant access to the site owner's test engines.
// Older servers may include local or private routes alongside public offers.
func roomModelOptions(_ room: Field) -> Field {
  let options = room["options"]
  if room["canManageModels"].flag { return options }
  return Field(Cast.publicNames.filter { key, _ in
    options[key].exists && room["offers"][key]["brand"].text == key
  })
}

struct RoomModelPickerSheet: View {
  let title: String
  let seat: String
  let seatLabel: String
  let currentModel: String
  let options: Field
  var offers = Field()
  var pro = false
  let canSwap: Bool
  let canApplyAll: Bool
  var onMix: (() -> Void)? = nil
  let onPick: (String, Bool) -> Void
  let onSwap: () -> Void
  let onInviteCode: (() -> Void)?

  @Environment(\.dismiss) private var dismiss

  private var sortedKeys: [String] {
    let keys = options.keys
    return keys.sorted { a, b in
      if a == "local" { return true }
      if b == "local" { return false }
      let la = options[a].text.isEmpty ? a : options[a].text
      let lb = options[b].text.isEmpty ? b : options[b].text
      return la.localizedStandardCompare(lb) == .orderedAscending
    }
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 8) {
          if canSwap || onInviteCode != nil {
            HStack(spacing: 8) {
              if canSwap {
                Button {
                  dismiss()
                  onSwap()
                } label: {
                  Label(tr("我坐 \(seatLabel)", "Take \(seatLabel)"), systemImage: "arrow.left.arrow.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 9))
                    .overlay(RoundedRectangle(cornerRadius: 9).stroke(.white.opacity(0.18)))
                }
                .buttonStyle(.plain)
              }
              if let onInviteCode {
                Button {
                  dismiss()
                  onInviteCode()
                } label: {
                  Label(tr("房号邀请", "Invite by code"), systemImage: "person.badge.plus")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Color(rgb: 0x80ddff))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .background(Color(rgb: 0x77cfff).opacity(0.08), in: RoundedRectangle(cornerRadius: 9))
                    .overlay(RoundedRectangle(cornerRadius: 9).stroke(Color(rgb: 0x77cfff).opacity(0.3)))
                }
                .buttonStyle(.plain)
              }
            }
          }

          if canApplyAll, let onMix {
            Button {
              dismiss()
              onMix()
            } label: {
              Label(tr("混合搭配基础 AI", "Mix basic AI players"), systemImage: "shuffle")
                .font(.system(size: 13, weight: .semibold))
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(Color.ice.opacity(0.08), in: RoundedRectangle(cornerRadius: 9))
            }.buttonStyle(.plain).foregroundStyle(Color.ice).accessibilityIdentifier("room-mix")
          }
          if sortedKeys.isEmpty {
            VStack(spacing: 10) {
              Image(systemName: "cpu")
                .font(.system(size: 28))
                .foregroundStyle(Color.dim)
              Text(tr("暂无开放的 AI 形象", "No AI characters available"))
                .font(.subheadline)
                .foregroundStyle(Color.dim)
                .multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity)
            .padding(24)
            .background(Color(rgb: 0x161822), in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(.white.opacity(0.1)))
          } else {
            VStack(spacing: 0) {
              ForEach(sortedKeys, id: \.self) { key in
                let label = Cast.publicNames[key] ?? (options[key].text.isEmpty ? Hub.label(key) : gameText(options[key].text))
                let selected = currentModel == key
                let offer = offers[key]
                let locked = offer["pro"].flag && !pro
                let badge = ArenaCredits.offerLabel(offer)
                HStack(spacing: 10) {
                  Button {
                    dismiss()
                    onPick(key, false)
                  } label: {
                    HStack(spacing: 10) {
                      if key == "local" {
                        Image(systemName: "cpu")
                          .font(.system(size: 14, weight: .semibold))
                          .foregroundStyle(Color.ice)
                          .frame(width: 24, height: 24)
                          .background(Color.ice.opacity(0.12), in: Circle())
                      } else if Cast.publicNames[key] != nil {
                        PlayerFace(avatar: key, size: 36)
                      } else {
                        ModelMark(model: key)
                          .frame(width: 24, height: 24)
                          .background(.white.opacity(0.08), in: Circle())
                      }
                      VStack(alignment: .leading, spacing: 3) {
                        Text(label)
                          .font(.system(size: 14, weight: selected ? .bold : .medium))
                          .foregroundStyle(selected ? Color.sand : .white)
                          .lineLimit(2)
                        if !badge.isEmpty {
                          HStack(spacing: 4) {
                            if locked { Image(systemName: "lock.fill") }
                            Text(badge)
                          }.font(.caption).foregroundStyle(Color.sand)
                        }
                      }
                      Spacer(minLength: 4)
                      if selected {
                        Image(systemName: "checkmark")
                          .font(.system(size: 13, weight: .bold))
                          .foregroundStyle(Color.sand)
                      }
                    }
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .contentShape(Rectangle())
                  }
                  .buttonStyle(.plain)

                  if canApplyAll && !locked {
                    Button {
                      dismiss()
                      onPick(key, true)
                    } label: {
                      Text(tr("用于全部 AI", "Use for all AI seats"))
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Color(rgb: 0xc4d5f2))
                        .padding(.horizontal, 8)
                        .frame(minHeight: 32)
                        .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 7))
                        .overlay(RoundedRectangle(cornerRadius: 7).stroke(.white.opacity(0.16)))
                        .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                  }
                }
                .disabled(locked)
                .padding(.horizontal, 12)
                .background(selected ? Color.sand.opacity(0.08) : .clear)
                .overlay(alignment: .bottom) {
                  Rectangle().fill(.white.opacity(0.1)).frame(height: 1)
                }
              }
            }
            .background(Color(rgb: 0x161822), in: RoundedRectangle(cornerRadius: 12))
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(.white.opacity(0.12)))
          }
        }
        .padding(12)
      }
      .background(Color(rgb: 0x0d0f17).ignoresSafeArea())
      .arenaSwipeBack { dismiss() }
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(tr("关闭", "Close")) { dismiss() }
        }
      }
    }
    .presentationDetents([.medium, .large])
    .preferredColorScheme(.dark)
  }
}
