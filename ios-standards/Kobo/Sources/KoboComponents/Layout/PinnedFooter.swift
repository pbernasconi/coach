import KoboTokens
import SwiftUI

/// How a pinned footer separates itself from the content scrolling under it.
public enum PinnedFooterStyle: Sendable, Equatable {
    /// Follows the theme: `.glass` for `Theme.SurfaceStyle.glass`, otherwise `.material`.
    case automatic
    /// Floating Liquid Glass controls with no panel behind them, grouped in one `GlassEffectContainer` so
    /// neighbouring buttons blend and morph. Pass glass buttons; the footer adds no glass of its own, so
    /// glass never stacks on glass (UI-10).
    case glass
    /// An edge-to-edge bar material with a top hairline that shows while content scrolls under the footer.
    case material
}

extension View {
    /// Pins primary actions to the bottom of the screen. The footer is a bottom safe area bar, so scrolling content
    /// stops above it, fades and blurs as it passes under (the system's soft scroll edge, as under the tab bar), and
    /// the home indicator area stays clear. Apply it to the scroll view: the
    /// `.material` footer then draws its top hairline only while content runs under it.
    ///
    ///     KoboScrollView { … }
    ///         .pinnedFooter { Button("Save", action: save).buttonStyle(.glassProminent) }
    public func pinnedFooter<Footer: View>(
        style: PinnedFooterStyle = .automatic,
        isPresented: Bool = true,
        @ViewBuilder footer: () -> Footer
    ) -> some View {
        modifier(PinnedFooterHost(style: style, isPresented: isPresented, footer: footer()))
    }
}

/// Watches the scroll view it is applied to, so the footer knows when content runs under it.
private struct PinnedFooterHost<Footer: View>: ViewModifier {
    @Environment(\.koboTheme) private var theme
    let style: PinnedFooterStyle
    let isPresented: Bool
    let footer: Footer
    @State private var contentIsUnder = false

    func body(content: Content) -> some View {
        content
            .onScrollGeometryChange(for: Bool.self) { geometry in
                FooterEdge.showsHairline(
                    contentHeight: geometry.contentSize.height,
                    visibleMaxY: geometry.visibleRect.maxY,
                    bottomInset: geometry.contentInsets.bottom
                )
            } action: { _, isUnder in
                contentIsUnder = isUnder
            }
            // A bar, not a plain inset: content scrolling under it softens and blurs away, like it does under the
            // tab bar, so floating glass buttons never sit on hard-edged rows.
            .safeAreaBar(edge: .bottom, spacing: clearance) {
                if isPresented {
                    PinnedFooter(style: style, showsEdge: contentIsUnder) { footer }
                }
            }
            .scrollEdgeEffectStyle(.soft, for: .bottom)
    }

    /// Room between the end of the content and the footer. Glass buttons float on a fade that reaches
    /// `ScrollEdgeFade.reach` above them, so the last row stops above the fade, sharp and clear of the buttons; the
    /// material bar is opaque and needs none.
    private var clearance: CGFloat {
        guard isPresented else { return 0 }
        return PinnedFooter<EmptyView>.resolve(style, surface: theme.surfaceStyle) == .glass ? ScrollEdgeFade.reach : 0
    }
}

/// The bottom action bar used by `.pinnedFooter`. Use it directly in custom layouts.
public struct PinnedFooter<Content: View>: View {
    @Environment(\.koboTheme) private var theme
    private let style: PinnedFooterStyle
    private let showsEdge: Bool
    private let content: Content

    /// A footer for a custom layout; its `.material` hairline always shows.
    public init(style: PinnedFooterStyle = .automatic, @ViewBuilder content: () -> Content) {
        self.init(style: style, showsEdge: true, content: content)
    }

    init(style: PinnedFooterStyle, showsEdge: Bool, @ViewBuilder content: () -> Content) {
        self.style = style
        self.showsEdge = showsEdge
        self.content = content()
    }

    public var body: some View {
        switch resolvedStyle {
        case .glass:
            GlassEffectContainer(spacing: Space.sm) {
                VStack(spacing: Space.sm) { content }
            }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, Space.gutter)
            .padding(.bottom, Space.sm)
            .background(alignment: .bottom) { ScrollEdgeFade() }
        case .automatic, .material:
            VStack(spacing: Space.sm) { content }
                .padding(.horizontal, Space.gutter)
                .padding(.top, Space.md)
                .padding(.bottom, Space.sm)
                .frame(maxWidth: .infinity)
                .background(.bar)
                .overlay(alignment: .top) {
                    Separator().opacity(showsEdge ? 1 : 0).koboAnimation(.state, value: showsEdge)
                }
        }
    }

    private var resolvedStyle: PinnedFooterStyle { Self.resolve(style, surface: theme.surfaceStyle) }

    static func resolve(_ style: PinnedFooterStyle, surface: Theme.SurfaceStyle) -> PinnedFooterStyle {
        guard style == .automatic else { return style }
        return surface == .glass ? .glass : .material
    }
}

/// The frosted fade behind floating bottom controls: content scrolling under them blurs and dims from clear (a little
/// above the controls) to frosted at the screen's bottom edge, like under the tab bar, so a glass button never sits on
/// sharp rows. `.pinnedFooter` adds it to glass footers; custom floating controls use `.scrollEdgeFade()`. It reaches
/// `reach` above them and down past the home indicator, and never takes touches.
struct ScrollEdgeFade: View {
    @Environment(\.koboTheme) private var theme

    /// How far above the controls the fade starts.
    static let reach = Space.xxl

    var body: some View {
        ZStack {
            Rectangle()
                .fill(.ultraThinMaterial)
                .mask(LinearGradient(stops: Self.blurStops, startPoint: .top, endPoint: .bottom))
            LinearGradient(
                colors: [theme.palette.canvas.opacity(0), theme.palette.canvas.opacity(Self.dimOpacity)],
                startPoint: .top,
                endPoint: .bottom
            )
        }
        .padding(.top, -Self.reach)
        .ignoresSafeArea(edges: .bottom)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// The blur fades in over the top half, then holds (maths constants, not colours).
    private static let blurStops: [Gradient.Stop] = [
        .init(color: .clear, location: 0),
        .init(color: .black, location: 0.55),
    ]
    /// How much of the canvas the fade lays over the content at the bottom.
    private static let dimOpacity: Double = 0.55
}

extension View {
    /// Lays the frosted bottom fade (`.pinnedFooter`'s glass backdrop) behind floating bottom controls that are not in
    /// a pinned footer, so content scrolling under them blurs away instead of showing sharp.
    public func scrollEdgeFade() -> some View {
        background(alignment: .bottom) { ScrollEdgeFade() }
    }
}

#if DEBUG
    private struct PinnedFooterPreview: View {
        let style: PinnedFooterStyle

        var body: some View {
            KoboScrollView {
                VStack(alignment: .leading, spacing: Space.md) {
                    ForEach(1..<31) { index in
                        Text("Row \(index)")
                    }
                }
                .padding(Space.gutter)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Theme.system.palette.canvas)
            .pinnedFooter(style: style) {
                Button("Save trip") {}
                    .buttonStyle(.glassProminent)
                    .controlSize(.large)
                    .frame(maxWidth: .infinity)
            }
        }
    }

    #Preview("Glass") { PinnedFooterPreview(style: .glass) }
    #Preview("Material, dark") { PinnedFooterPreview(style: .material).preferredColorScheme(.dark) }
    #Preview("AX3") { PinnedFooterPreview(style: .automatic).dynamicTypeSize(.accessibility3) }
#endif
