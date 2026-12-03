// What lies over the top of the chat — its header — with a blur behind it
// that fades out below it, so the conversation softens as it passes under
// rather than stopping at a line. The JS half is src/components/EdgeOver.tsx.
//
// iOS 26's own soft scroll edge was tried first and drew nothing here: it
// takes its shape from UIKit labels and controls, and finds none in what
// React Native draws.

import ExpoModulesCore
import UIKit

public class KetEdgeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KetEdge")

    View(EdgeOverView.self) {}
  }
}

class EdgeOverView: ExpoView {
  /// How far under the bar the blur fades out: FADE in EdgeOver.tsx.
  private let fade: CGFloat = 36
  private let blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterialDark))
  private let fading = GradientView()
  /// The desk's black at 0.7 over the blur, so the bar is dark like the
  /// status bar it runs up behind, with the conversation still showing
  /// through. Inside the blur, so the mask fades it out with the blur.
  private let tint = UIView()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    blur.isUserInteractionEnabled = false
    // Under everything React mounts here, wherever it lands among them.
    blur.layer.zPosition = -1
    fading.gradient.colors = [UIColor.black.cgColor, UIColor.black.cgColor, UIColor.clear.cgColor]
    blur.mask = fading
    tint.backgroundColor = UIColor(red: 5 / 255, green: 6 / 255, blue: 7 / 255, alpha: 0.7)
    tint.isUserInteractionEnabled = false
    blur.contentView.addSubview(tint)
    addSubview(blur)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let height = bounds.height + fade
    blur.frame = CGRect(x: 0, y: 0, width: bounds.width, height: height)
    fading.frame = blur.bounds
    tint.frame = blur.bounds
    // Whole behind the bar, then thinning to nothing.
    fading.gradient.locations = [0, NSNumber(value: Double(max(0, bounds.height - 8) / height)), 1]
  }
}

/// A view that is a gradient, to mask the blur with.
class GradientView: UIView {
  override class var layerClass: AnyClass { CAGradientLayer.self }
  var gradient: CAGradientLayer { layer as! CAGradientLayer }
}
