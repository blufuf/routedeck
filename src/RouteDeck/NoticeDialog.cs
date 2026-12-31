using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace RouteDeck.Core;

public enum NoticeKind { Info, Success, Error }

/// <summary>Small RouteDeck-styled information dialog used for update results and errors.</summary>
public sealed class NoticeDialog : Form
{
    private const int WmNcLButtonDown = 0x00A1;
    private const int HtCaption = 0x0002;

    private static readonly Color BgTop = Color.FromArgb(13, 22, 38);
    private static readonly Color BgBottom = Color.FromArgb(8, 13, 22);
    private static readonly Color TextPrimary = Color.FromArgb(244, 247, 251);
    private static readonly Color TextMuted = Color.FromArgb(146, 159, 180);
    private static readonly Color TextDim = Color.FromArgb(98, 113, 137);
    private static readonly Color Accent = Color.FromArgb(243, 168, 59);
    private static readonly Color Border = Color.FromArgb(36, 52, 76);
    private static readonly Color Success = Color.FromArgb(72, 197, 126);
    private static readonly Color Error = Color.FromArgb(255, 139, 126);

    private readonly string _heading;
    private readonly string _message;
    private readonly NoticeKind _kind;
    private readonly string _subtitle;
    private readonly float _scale;
    private readonly NoticeButton _button;
    private readonly NoticeButton _closeButton;
    private readonly Font _fontBrand;
    private readonly Font _fontBrandSub;
    private readonly Font _fontHeading;
    private readonly Font _fontMessage;
    private readonly Font _fontButton;
    private readonly Font _fontBadge;
    private readonly Font _fontClose;

    public NoticeDialog(string heading, string message, NoticeKind kind = NoticeKind.Info, string subtitle = "Обновления")
    {
        _heading = heading;
        _message = message;
        _kind = kind;
        _subtitle = subtitle;

        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint |
                 ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterParent;
        ShowInTaskbar = false;
        MaximizeBox = false;
        MinimizeBox = false;
        KeyPreview = true;
        TopMost = false;
        BackColor = BgBottom;
        AutoScaleMode = AutoScaleMode.None;
        Text = "RouteDeck — " + subtitle;

        using (var graphics = CreateGraphics())
            _scale = Math.Max(1f, graphics.DpiX / 96f);
        ClientSize = new Size(I(520), I(300));
        MinimumSize = ClientSize;
        MaximumSize = ClientSize;

        _fontBrand = new Font("Segoe UI Semibold", 11.5f, FontStyle.Regular, GraphicsUnit.Point);
        _fontBrandSub = new Font("Segoe UI", 8f, FontStyle.Regular, GraphicsUnit.Point);
        _fontHeading = new Font("Segoe UI Semibold", 17f, FontStyle.Regular, GraphicsUnit.Point);
        _fontMessage = new Font("Segoe UI", 10.5f, FontStyle.Regular, GraphicsUnit.Point);
        _fontButton = new Font("Segoe UI Semibold", 10f, FontStyle.Regular, GraphicsUnit.Point);
        _fontBadge = new Font("Segoe UI Semibold", 11f, FontStyle.Regular, GraphicsUnit.Point);
        _fontClose = new Font("Segoe UI", 10f, FontStyle.Regular, GraphicsUnit.Point);

        _button = new NoticeButton
        {
            Text = "Понятно",
            Font = _fontButton,
            Primary = true,
            SurfaceColor = Color.FromArgb(9, 15, 25),
            TabIndex = 0,
        };
        _closeButton = new NoticeButton
        {
            Text = "✕",
            Font = _fontClose,
            CloseStyle = true,
            SurfaceColor = Color.FromArgb(10, 17, 29),
            TabStop = false,
            TabIndex = 1,
        };
        Controls.Add(_button);
        Controls.Add(_closeButton);
        _button.Click += (_, _) => Close();
        _closeButton.Click += (_, _) => Close();
        AcceptButton = _button;
        LayoutControls();
        Region = new Region(RoundedRect(new RectangleF(0, 0, Width, Height), S(18)));
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ClassStyle |= 0x20000;
            return cp;
        }
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (Width <= 0 || Height <= 0) return;
        Region?.Dispose();
        Region = new Region(RoundedRect(new RectangleF(0, 0, Width, Height), S(18)));
        LayoutControls();
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        _button.Focus();
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (e.Button == MouseButtons.Left && e.Y <= I(60) && e.X < Width - I(54))
        {
            ReleaseCapture();
            SendMessage(Handle, WmNcLButtonDown, (IntPtr)HtCaption, IntPtr.Zero);
        }
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.KeyCode == Keys.Escape || e.KeyCode == Keys.Enter)
        {
            e.Handled = true;
            Close();
        }
    }

    protected override void OnPaintBackground(PaintEventArgs e)
    {
        using var brush = new LinearGradientBrush(ClientRectangle, BgTop, BgBottom, 45f);
        e.Graphics.FillRectangle(brush, ClientRectangle);
        using var glow = new GraphicsPath();
        glow.AddEllipse(S(-50), S(15), S(220), S(220));
        using var pathBrush = new PathGradientBrush(glow)
        {
            CenterColor = Color.FromArgb(28, Accent),
            SurroundColors = new[] { Color.FromArgb(0, Accent) },
        };
        e.Graphics.FillPath(pathBrush, glow);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using (var border = new Pen(Border, S(1)))
            g.DrawPath(border, RoundedRect(new RectangleF(0.5f, 0.5f, Width - 1, Height - 1), S(18)));

        DrawLogo(g, new RectangleF(S(24), S(16), S(30), S(30)));
        TextRenderer.DrawText(g, "RouteDeck", _fontBrand, new Point(I(64), I(13)), TextPrimary,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        TextRenderer.DrawText(g, _subtitle, _fontBrandSub, new Point(I(65), I(37)), TextDim,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        using (var separator = new Pen(Color.FromArgb(27, 42, 64), S(1)))
            g.DrawLine(separator, S(24), S(60), Width - S(24), S(60));

        var iconRect = new RectangleF(S(30), S(90), S(62), S(62));
        DrawLogo(g, iconRect);
        DrawStatusBadge(g, iconRect);

        TextRenderer.DrawText(g, _heading, _fontHeading, new Rectangle(I(112), I(78), Width - I(140), I(34)), TextPrimary,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis);
        TextRenderer.DrawText(g, _message, _fontMessage, new Rectangle(I(114), I(114), Width - I(142), I(92)), TextMuted,
            TextFormatFlags.NoPadding | TextFormatFlags.WordBreak | TextFormatFlags.TextBoxControl);
    }

    private void DrawStatusBadge(Graphics g, RectangleF iconRect)
    {
        var color = _kind switch { NoticeKind.Success => Success, NoticeKind.Error => Error, _ => Accent };
        var size = S(24);
        var badge = new RectangleF(iconRect.Right - size * 0.70f, iconRect.Bottom - size * 0.70f, size, size);
        using (var fill = new SolidBrush(Color.FromArgb(11, 18, 30))) g.FillEllipse(fill, badge);
        using (var ring = new SolidBrush(color)) g.FillEllipse(ring, badge.X + 3, badge.Y + 3, badge.Width - 6, badge.Height - 6);
        if (_kind == NoticeKind.Success)
        {
            using var check = new Pen(Color.FromArgb(12, 40, 22), S(2.2f)) { StartCap = LineCap.Round, EndCap = LineCap.Round };
            var cx = badge.X + badge.Width / 2f;
            var cy = badge.Y + badge.Height / 2f;
            g.DrawLines(check, new[]
            {
                new PointF(cx - S(5), cy),
                new PointF(cx - S(1.5f), cy + S(3.5f)),
                new PointF(cx + S(5.5f), cy - S(4)),
            });
        }
        else
        {
            var glyph = _kind == NoticeKind.Error ? "!" : "i";
            TextRenderer.DrawText(g, glyph, _fontBadge, Rectangle.Round(badge), Color.FromArgb(22, 16, 6),
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
        }
    }

    private void LayoutControls()
    {
        if (_button is null) return;
        _button.Size = new Size(I(132), I(42));
        _button.Location = new Point(Width - I(28) - _button.Width, Height - I(24) - _button.Height);
        _closeButton.Size = new Size(I(30), I(30));
        _closeButton.Location = new Point(Width - I(18) - _closeButton.Width, I(15));
    }

    private static void DrawLogo(Graphics g, RectangleF rect)
    {
        using var tile = RoundedRect(rect, rect.Width * 0.285f);
        using (var brush = new LinearGradientBrush(rect, Color.FromArgb(255, 196, 72), Color.FromArgb(232, 142, 18), 45f))
            g.FillPath(brush, tile);
        PointF Map(float x, float y) => new(
            rect.X + rect.Width * (x - 2f) / 44f,
            rect.Y + rect.Height * (y - 2f) / 44f);
        using var route = new GraphicsPath();
        var p0 = Map(16, 35);
        var p1 = Map(16, 27);
        var p2 = Map(18, 24);
        var p3 = Map(24, 21);
        var p4 = Map(28.4f, 18.8f);
        var p5 = Map(31.5f, 17.7f);
        var p6 = Map(31, 13.8f);
        route.AddBezier(p0, p1, p2, p3);
        route.AddBezier(p3, p4, p5, p6);
        using (var pen = new Pen(Color.FromArgb(23, 18, 11), rect.Width * 0.063f)
               { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
            g.DrawPath(pen, route);
        using var dot = new SolidBrush(Color.FromArgb(23, 18, 11));
        var r = rect.Width * 2.6f / 48f;
        var d1 = Map(31, 13.8f);
        var d2 = Map(16, 35);
        g.FillEllipse(dot, d1.X - r, d1.Y - r, r * 2, r * 2);
        g.FillEllipse(dot, d2.X - r, d2.Y - r, r * 2, r * 2);
    }

    private static GraphicsPath RoundedRect(RectangleF rect, float radius)
    {
        var path = new GraphicsPath();
        if (rect.Width <= 0f || rect.Height <= 0f || radius <= 0f) return path;
        var diameter = Math.Min(radius * 2f, Math.Min(rect.Width, rect.Height));
        path.AddArc(rect.X, rect.Y, diameter, diameter, 180, 90);
        path.AddArc(rect.Right - diameter, rect.Y, diameter, diameter, 270, 90);
        path.AddArc(rect.Right - diameter, rect.Bottom - diameter, diameter, diameter, 0, 90);
        path.AddArc(rect.X, rect.Bottom - diameter, diameter, diameter, 90, 90);
        path.CloseFigure();
        return path;
    }

    private int I(float logical) => (int)Math.Round(logical * _scale);
    private float S(float logical) => logical * _scale;

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();

    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _fontBrand.Dispose();
            _fontBrandSub.Dispose();
            _fontHeading.Dispose();
            _fontMessage.Dispose();
            _fontButton.Dispose();
            _fontBadge.Dispose();
            _fontClose.Dispose();
            _button.Dispose();
            _closeButton.Dispose();
        }
        base.Dispose(disposing);
    }

    private sealed class NoticeButton : Button
    {
        private bool _hover;
        private bool _pressed;
        public bool Primary { get; set; }
        public bool CloseStyle { get; set; }
        public Color SurfaceColor { get; set; } = Color.FromArgb(9, 15, 25);

        public NoticeButton()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint |
                     ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            BackColor = SurfaceColor;
            ForeColor = TextPrimary;
            FlatStyle = FlatStyle.Flat;
            FlatAppearance.BorderSize = 0;
            UseVisualStyleBackColor = false;
            Cursor = Cursors.Hand;
            TextAlign = ContentAlignment.MiddleCenter;
        }

        protected override void OnMouseEnter(EventArgs e) { _hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { _hover = false; _pressed = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { _pressed = true; Invalidate(); base.OnMouseDown(e); }
        protected override void OnMouseUp(MouseEventArgs e) { _pressed = false; Invalidate(); base.OnMouseUp(e); }

        protected override void OnPaintBackground(PaintEventArgs e)
        {
            using var brush = new SolidBrush(SurfaceColor);
            e.Graphics.FillRectangle(brush, ClientRectangle);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (var backdrop = new SolidBrush(SurfaceColor)) g.FillRectangle(backdrop, ClientRectangle);
            var scale = Math.Max(1f, g.DpiX / 96f);
            var rect = new RectangleF(0, 0, Width - 1, Height - 1);
            var radius = Math.Min(CloseStyle ? rect.Height / 2f : 12f * scale, rect.Height / 2f);
            using var path = RoundedRect(rect, radius);
            if (CloseStyle)
            {
                if (_hover || _pressed)
                {
                    using var hoverBrush = new SolidBrush(Color.FromArgb(24, 38, 59));
                    g.FillPath(hoverBrush, path);
                }
                TextRenderer.DrawText(g, Text, Font, ClientRectangle, _hover ? TextPrimary : TextDim,
                    TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
                return;
            }
            var fill = _pressed ? Color.FromArgb(222, 148, 39) : _hover ? Color.FromArgb(255, 188, 84) : Accent;
            using (var brush = new SolidBrush(fill)) g.FillPath(brush, path);
            TextRenderer.DrawText(g, Text, Font, ClientRectangle, Color.FromArgb(25, 18, 8),
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        }
    }
}
