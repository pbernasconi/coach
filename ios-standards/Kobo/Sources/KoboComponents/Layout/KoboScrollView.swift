import KoboTokens
import SwiftUI

/// The vertical scroll view every page uses. Its content is exactly as wide as the scroll view, so a page never pans
/// sideways: a child that asks for more width (an unwrapped line, a fixed frame, a row of tags) is laid out at the
/// page's width instead of stretching the scrollable area past the screen and letting the whole page slide left and
/// right. Content narrower than the page is centred, as in a plain `ScrollView`.
///
///     KoboScrollView {
///         VStack(alignment: .leading) { … }.pageColumn()
///     }
///     .scrollDismissesKeyboard(.interactively)
///
/// Scroll modifiers (`scrollPosition`, `defaultScrollAnchor`, `refreshable`, `scrollBounceBehavior`) go on it as on
/// a `ScrollView`. For a sideways carousel, use `ScrollView(.horizontal)`.
public struct KoboScrollView<Content: View>: View {
    private let showsIndicators: Bool
    private let content: Content

    /// - Parameter showsIndicators: false hides the scroll bar.
    public init(showsIndicators: Bool = true, @ViewBuilder content: () -> Content) {
        self.showsIndicators = showsIndicators
        self.content = content()
    }

    public var body: some View {
        ScrollView(.vertical, showsIndicators: showsIndicators) {  // ios-guard: allow the one vertical ScrollView
            content.fitsScrollWidth()
        }
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
    }
}

extension View {
    /// Pins the view to the width of the scroll view it sits in, so it can never make a vertical scroll view wider
    /// than the screen. `KoboScrollView` applies it; use it directly only inside a vertical `ScrollView` that needs
    /// its own setup (a chat transcript that scrolls from the bottom).
    public func fitsScrollWidth() -> some View {
        containerRelativeFrame(.horizontal)
    }
}

#if DEBUG
    private struct KoboScrollViewPreview: View {
        @Environment(\.koboTheme) private var theme

        var body: some View {
            KoboScrollView {
                VStack(alignment: .leading, spacing: Space.lg) {
                    SectionHeader("Packing list", subtitle: "Never wider than the screen")
                    // A line that refuses to wrap: clipped at the edge, and the page still only scrolls up and down.
                    Text(verbatim: "Passport, charger, umbrella, sunglasses, adapters, snacks and a book for the train")
                        .fixedSize()
                    ForEach(1..<12) { index in
                        Text(verbatim: "Item \(index)").frame(maxWidth: .infinity, alignment: .leading).koboCard()
                    }
                }
                .pageColumn()
            }
            .background(theme.palette.canvas)
        }
    }

    #Preview("Scroll view") { KoboScrollViewPreview() }
    #Preview("Scroll view · dark") { KoboScrollViewPreview().preferredColorScheme(.dark) }
    #Preview("Scroll view · AX3") { KoboScrollViewPreview().dynamicTypeSize(.accessibility3) }
#endif
