// What the widget reads of the app's: the view a paired Mac sealed to this
// phone's push key, and the Mac's name. The same Keychain entries, and the
// same HPKE, as the notification extension's
// (targets/notification-service/NotificationService.swift) — a Live
// Activity is pushed sealed like a notice, under its own info, so neither
// can be passed off as the other.

import CryptoKit
import Foundation
import Security

/// Binds a sealed view to the Live Activity: the Mac's `INFO` for it.
private let sealedFor = Data("ket activity v1".utf8)

/// The length of HPKE's encapsulated key for X25519, which leads the sealed bytes.
private let encapsulatedLength = 32

/// The view sealed in a push's content state, opened: HPKE base mode with
/// DHKEM(X25519, HKDF-SHA256), HKDF-SHA256 and ChaCha20-Poly1305, no
/// associated data. Nil when there is nothing to open or it won't open: no
/// key, or a key made since the Mac was told.
func open(_ sealed: String?) -> KetActivityView? {
  guard let sealed,
    let bytes = Data(base64Encoded: sealed),
    bytes.count > encapsulatedLength,
    let secret = keychainString("ket.push.key").flatMap(base64URL),
    let key = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: secret)
  else { return nil }
  do {
    var recipient = try HPKE.Recipient(
      privateKey: key,
      ciphersuite: .Curve25519_SHA256_ChachaPoly,
      info: sealedFor,
      encapsulatedKey: Data(bytes.prefix(encapsulatedLength))
    )
    let plain = try recipient.open(Data(bytes.dropFirst(encapsulatedLength)))
    let view = try JSONDecoder().decode(KetActivityView.self, from: plain)
    return view.v == 1 ? view : nil
  } catch {
    return nil
  }
}

/// The paired Mac's name, as the app saved it when it paired. Always, unlike
/// a notice's: the activity is one per Mac, and says which.
func desktopName(_ host: String) -> String? {
  guard let text = keychainString("ket.host.\(host)"),
    let saved = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
    let name = saved["name"] as? String, !name.isEmpty
  else { return nil }
  return name
}

/// An entry the app keeps through expo-secure-store: a generic password
/// under its service, with the entry's name as the account, in bytes. Its
/// own service first, then the one entries were written under before it
/// marked them as needing no authentication.
private func keychainString(_ name: String) -> String? {
  for service in ["app:no-auth", "app"] {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: Data(name.utf8),
      kSecMatchLimit as String: kSecMatchLimitOne,
      kSecReturnData as String: true,
    ]
    var item: CFTypeRef?
    if SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
      let data = item as? Data,
      let text = String(data: data, encoding: .utf8)
    {
      return text
    }
  }
  return nil
}

/// Unpadded base64url, as the app writes keys.
private func base64URL(_ text: String) -> Data? {
  var standard = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
  standard += String(repeating: "=", count: (4 - standard.count % 4) % 4)
  return Data(base64Encoded: standard)
}
