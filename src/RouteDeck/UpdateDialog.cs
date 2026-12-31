using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace RouteDeck.Core;

/// <summary>
/// RouteDeck-styled update dialog. It starts as a compact confirmation card and
/// turns into an animated progress card while the release is downloading.
/// </summary>
public sealed class UpdateDialog : Form
{
    private enum DialogState { Prompt, Updating, Error, Completed }

    private const int WmNcLButtonDown = 0x00A1;
    private const int HtCaption = 0x0002;

    private static readonly Color BgTop = Color.FromArgb(13, 22, 38);
    private static readonly Color BgBottom = Color.FromArgb(8, 13, 22);
    private static readonly Color TextPrimary = Color.FromArgb(244, 247, 251);
    private static readonly Color TextMuted = Color.FromArgb(146, 159, 180);
    private static readonly Color TextDim = Color.FromArgb(98, 113, 137);
    private static readonly Color Accent = Color.FromArgb(243, 168, 59);
    private static readonly Color AccentSoft = Color.FromArgb(255, 196, 80);
    private static readonly Color Border = Color.FromArgb(36, 52, 76);
    private static readonly Color ErrorColor = Color.FromArgb(255, 139, 126);
    private static readonly Color Track = Color.FromArgb(24, 36, 55);

    private readonly UpdateRelease _release;
    private readonly string _installedVersion;
    private readonly float _scale;
    private readonly System.Windows.Forms.Timer _timer;
    private readonly RoundedButton _primaryButton;
    private readonly RoundedButton _secondaryButton;
    private readonly RoundedButton _closeButton;
    private readonly RoundedButton _minimizeButton;

    private DialogState _state = DialogState.Prompt;
    private string _status = "";
    private string _detail = "";
    private string _error = "";
    private long _received;
    private long _total;
    private float _progress;
    private bool _indeterminate = true;
    private bool _cancelling;
    private bool _allowClose;
    private float _phase;
    private CancellationTokenSource? _cts;

    private readonly Font _fontBrand;
    private readonly Font _fontBrandSub;
    private readonly Font _fontTitle;
    private readonly Font _fontSubtitle;
    private readonly Font _fontBody;
    private readonly Font _fontSmall;
    private readonly Font _fontButton;
    private readonly Font _fontStatus;
    private readonly Font _fontPercent;
    private readonly Font _fontPill;
    private readonly Font _fontArrow;

    public event EventHandler? UpdateRequested;

    public bool UpdateLaunched { get; private set; }

    public CancellationToken CancellationToken => _cts?.Token ?? CancellationToken.None;

    public UpdateDialog(UpdateRelease release, string installedVersion)
    {
        _release = release;
        _installedVersion = installedVersion;

        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint |
                 ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterParent;
        ShowInTaskbar = true;
        MaximizeBox = false;
        MinimizeBox = false;
        KeyPreview = true;
        TopMost = false;
        BackColor = BgBottom;
        AutoScaleMode = AutoScaleMode.None;
        Text = "Обновление RouteDeck";

        using (var graphics = CreateGraphics())
            _scale = Math.Max(1f, graphics.DpiX / 96f);
        ClientSize = new Size(I(580), I(380));
        MinimumSize = ClientSize;
        MaximumSize = ClientSize;

        _fontBrand = new Font("Segoe UI Semibold", 11.5f, FontStyle.Regular, GraphicsUnit.Point);
        _fontBrandSub = new Font("Segoe UI", 8f, FontStyle.Regular, GraphicsUnit.Point);
        _fontTitle = new Font("Segoe UI Semibold", 19f, FontStyle.Regular, GraphicsUnit.Point);
        _fontSubtitle = new Font("Segoe UI", 10.5f, FontStyle.Regular, GraphicsUnit.Point);
        _fontBody = new Font("Segoe UI", 10.5f, FontStyle.Regular, GraphicsUnit.Point);
        _fontSmall = new Font("Segoe UI", 9f, FontStyle.Regular, GraphicsUnit.Point);
        _fontButton = new Font("Segoe UI Semibold", 10f, FontStyle.Regular, GraphicsUnit.Point);
        _fontStatus = new Font("Segoe UI Semibold", 11.5f, FontStyle.Regular, GraphicsUnit.Point);
        _fontPercent = new Font("Segoe UI Semibold", 13f, FontStyle.Regular, GraphicsUnit.Point);
        _fontPill = new Font("Segoe UI Semibold", 10f, FontStyle.Regular, GraphicsUnit.Point);
        _fontArrow = new Font("Segoe UI Semibold", 13f, FontStyle.Regular, GraphicsUnit.Point);

        _primaryButton = new RoundedButton
        {
            Text = "Обновить",
            Font = _fontButton,
            Primary = true,
            SurfaceColor = Color.FromArgb(9, 15, 25),
            TabIndex = 0,
        };
        _secondaryButton = new RoundedButton
        {
            Text = "Позже",
            Font = _fontButton,
            Primary = false,
            SurfaceColor = Color.FromArgb(10, 16, 27),
            TabIndex = 1,
        };
        _closeButton = new RoundedButton
        {
            Text = "✕",
            Font = new Font("Segoe UI", 10f, FontStyle.Regular, GraphicsUnit.Point),
            CloseStyle = true,
            SurfaceColor = Color.FromArgb(10, 17, 29),
            TabStop = false,
            TabIndex = 2,
        };
        _minimizeButton = new RoundedButton
        {
            Text = "—",
            Font = new Font("Segoe UI", 10f, FontStyle.Regular, GraphicsUnit.Point),
            CloseStyle = true,
            SurfaceColor = Color.FromArgb(10, 17, 29),
            TabStop = false,
            TabIndex = 3,
        };
        Controls.Add(_primaryButton);
        Controls.Add(_secondaryButton);
        Controls.Add(_closeButton);
        Controls.Add(_minimizeButton);

        _primaryButton.Click += (_, _) => OnPrimaryClicked();
        _secondaryButton.Click += (_, _) => OnSecondaryClicked();
        _closeButton.Click += (_, _) => OnCloseClicked();
        _minimizeButton.Click += (_, _) => WindowState = FormWindowState.Minimized;

        _timer = new System.Windows.Forms.Timer { Interval = 30 };
        _timer.Tick += (_, _) =>
        {
            _phase += 0.03f;
            if (_phase >= 1f) _phase -= 1f;
            Invalidate();
        };

        UpdateControls();
        LayoutControls();
        Region = new Region(RoundedRect(new RectangleF(0, 0, Width, Height), S(18)));
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ClassStyle |= 0x20000; // CS_DROPSHADOW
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
        if (_state == DialogState.Prompt) _primaryButton.Focus();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!_allowClose && (_state == DialogState.Updating || _state == DialogState.Completed))
        {
            e.Cancel = true;
            if (_state == DialogState.Updating) CancelUpdate();
            return;
        }
        base.OnFormClosing(e);
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (e.Button == MouseButtons.Left && e.Y <= I(64) && e.X < Width - I(54))
        {
            ReleaseCapture();
            SendMessage(Handle, WmNcLButtonDown, (IntPtr)HtCaption, IntPtr.Zero);
        }
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.KeyCode == Keys.Escape)
        {
            e.Handled = true;
            if (_state == DialogState.Updating) CancelUpdate();
            else if (_state == DialogState.Prompt || _state == DialogState.Error) Close();
        }
    }

    protected override void OnPaintBackground(PaintEventArgs e)
    {
        using var brush = new LinearGradientBrush(ClientRectangle, BgTop, BgBottom, 45f);
        e.Graphics.FillRectangle(brush, ClientRectangle);
        // Soft amber glow behind the icon area.
        using var glow = new GraphicsPath();
        glow.AddEllipse(S(-45), S(10), S(230), S(230));
        using var pathBrush = new PathGradientBrush(glow)
        {
            CenterColor = Color.FromArgb(32, Accent),
            SurroundColors = new[] { Color.FromArgb(0, Accent) },
        };
        e.Graphics.FillPath(pathBrush, glow);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;

        // Subtle outer border.
        using (var border = new Pen(Border, S(1)))
            g.DrawPath(border, RoundedRect(new RectangleF(0.5f, 0.5f, Width - 1, Height - 1), S(18)));

        // Header.
        var smallLogo = new RectangleF(S(26), S(17), S(32), S(32));
        DrawLogo(g, smallLogo);
        TextRenderer.DrawText(g, "RouteDeck", _fontBrand, new Point(I(68), I(14)), TextPrimary,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        TextRenderer.DrawText(g, "Обновление приложения", _fontBrandSub, new Point(I(69), I(39)), TextDim,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        using (var separator = new Pen(Color.FromArgb(27, 42, 64), S(1)))
            g.DrawLine(separator, S(26), S(64), Width - S(26), S(64));

        // Icon area.
        var iconRing = new RectangleF(S(30), S(84), S(72), S(72));
        if (_state == DialogState.Updating || _state == DialogState.Completed)
            DrawAnimatedIcon(g, iconRing);
        else
            DrawLogo(g, iconRing);

        // Title and subtitle.
        string title, subtitle;
        switch (_state)
        {
            case DialogState.Prompt:
                title = "Доступно обновление";
                subtitle = $"RouteDeck {_release.Version} уже готов";
                break;
            case DialogState.Updating:
                title = "Обновляем RouteDeck";
                subtitle = $"Версия {_release.Version} · {SizeInMb(_release.Size)}";
                break;
            case DialogState.Error:
                title = "Не удалось обновить";
                subtitle = "Можно попробовать ещё раз";
                break;
            default:
                title = "Почти готово";
                subtitle = $"Версия {_release.Version} устанавливается";
                break;
        }
        TextRenderer.DrawText(g, title, _fontTitle, new Point(I(120), I(80)), TextPrimary,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis);
        TextRenderer.DrawText(g, subtitle, _fontSubtitle, new Point(I(123), I(119)), TextMuted,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis);

        if (_state == DialogState.Prompt)
            DrawPrompt(g);
        else if (_state == DialogState.Updating || _state == DialogState.Completed)
            DrawProgress(g);
        else
            DrawError(g);
    }

    private void DrawPrompt(Graphics g)
    {
        // Installed → available version.
        TextRenderer.DrawText(g, "Установлена", _fontSmall, new Point(I(30), I(162)), TextDim,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        TextRenderer.DrawText(g, "Доступна", _fontSmall, new Point(I(178), I(162)), TextDim,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        DrawPill(g, new RectangleF(S(30), S(180), S(104), S(32)), _installedVersion, false);
        TextRenderer.DrawText(g, "→", _fontArrow, new Point(I(142), I(183)), Accent,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        DrawPill(g, new RectangleF(S(178), S(180), S(104), S(32)), _release.Version, true);

        TextRenderer.DrawText(g, "Установим новую версию и перезапустим приложение.\nНастройки и данные останутся на месте.",
            _fontBody, new Rectangle(I(30), I(230), Width - I(60), I(62)), TextMuted,
            TextFormatFlags.NoPadding | TextFormatFlags.WordBreak | TextFormatFlags.TextBoxControl);
    }

    private void DrawProgress(Graphics g)
    {
        var status = _state == DialogState.Completed ? "Запускаем установку…" : (_status.Length > 0 ? _status : "Скачиваем обновление…");
        TextRenderer.DrawText(g, status, _fontStatus, new Point(I(30), I(168)), TextPrimary,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis);
        if (!_indeterminate && _state == DialogState.Updating)
        {
            var pct = Math.Clamp((int)Math.Round(_progress * 100f), 0, 100);
            TextRenderer.DrawText(g, $"{pct}%", _fontPercent, new Rectangle(I(Width) - I(116), I(164), I(86), I(26)),
                AccentSoft, TextFormatFlags.NoPadding | TextFormatFlags.Right | TextFormatFlags.SingleLine);
        }

        DrawProgressBar(g, new RectangleF(S(30), S(200), S(520), S(14)));

        var detail = _state == DialogState.Completed
            ? "RouteDeck закроется и снова откроется через мгновение."
            : _detail;
        if (!string.IsNullOrEmpty(detail))
            TextRenderer.DrawText(g, detail, _fontSmall, new Rectangle(I(30), I(224), Width - I(60), I(22)), TextMuted,
                TextFormatFlags.NoPadding | TextFormatFlags.WordBreak | TextFormatFlags.EndEllipsis);
        if (_state == DialogState.Updating)
            TextRenderer.DrawText(g, "Приложение перезапустится само.", _fontSmall,
                new Point(I(30), I(322)), TextDim, TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        else
            TextRenderer.DrawText(g, "Установка начнётся автоматически.", _fontSmall,
                new Point(I(30), I(322)), TextDim, TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
    }

    private void DrawError(Graphics g)
    {
        using var box = RoundedRect(new RectangleF(S(30), S(172), S(520), S(108)), S(14));
        using var fill = new SolidBrush(Color.FromArgb(36, 19, 23));
        using var pen = new Pen(Color.FromArgb(93, 43, 47), S(1));
        g.FillPath(fill, box);
        g.DrawPath(pen, box);
        TextRenderer.DrawText(g, string.IsNullOrWhiteSpace(_error) ? "Неизвестная ошибка" : _error,
            _fontBody, new Rectangle(I(46), I(186), I(488), I(82)), ErrorColor,
            TextFormatFlags.NoPadding | TextFormatFlags.WordBreak | TextFormatFlags.TextBoxControl | TextFormatFlags.EndEllipsis);
    }

    private void DrawPill(Graphics g, RectangleF rect, string text, bool active)
    {
        using var path = RoundedRect(rect, rect.Height / 2f);
        using var fill = new SolidBrush(active ? Color.FromArgb(45, 37, 22) : Color.FromArgb(19, 30, 47));
        using var pen = new Pen(active ? Color.FromArgb(126, 95, 39) : Color.FromArgb(42, 60, 86), S(1));
        g.FillPath(fill, path);
        g.DrawPath(pen, path);
        TextRenderer.DrawText(g, text, _fontPill, Rectangle.Round(rect), active ? AccentSoft : TextPrimary,
            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
    }

    private void DrawProgressBar(Graphics g, RectangleF rect)
    {
        using var trackPath = RoundedRect(rect, rect.Height / 2f);
        using var trackBrush = new SolidBrush(Track);
        g.FillPath(trackBrush, trackPath);
        var saved = g.Save();
        g.SetClip(trackPath, CombineMode.Intersect);
        if (_indeterminate || _state == DialogState.Completed)
        {
            var width = rect.Width * 0.36f;
            var x = rect.X - width + (rect.Width + width) * EaseInOut(_phase);
            using var brush = new LinearGradientBrush(new RectangleF(x, rect.Y, width, rect.Height),
                Color.FromArgb(0, Accent), Color.FromArgb(255, Accent), 0f);
            var blend = new ColorBlend(3)
            {
                Colors = new[] { Color.FromArgb(0, Accent), AccentSoft, Color.FromArgb(0, Accent) },
                Positions = new[] { 0f, 0.5f, 1f },
            };
            brush.InterpolationColors = blend;
            using var pill = RoundedRect(new RectangleF(x, rect.Y, width, rect.Height), rect.Height / 2f);
            g.FillPath(brush, pill);
        }
        else
        {
            var width = Math.Max(rect.Height, rect.Width * Math.Clamp(_progress, 0f, 1f));
            var fillRect = new RectangleF(rect.X, rect.Y, width, rect.Height);
            using var brush = new LinearGradientBrush(fillRect, Color.FromArgb(225, 137, 17), AccentSoft, 0f);
            using var fillPath = RoundedRect(fillRect, rect.Height / 2f);
            g.FillPath(brush, fillPath);
            // Shimmer running over the filled part.
            var savedFill = g.Save();
            g.SetClip(fillPath, CombineMode.Intersect);
            var bandWidth = rect.Width * 0.20f;
            var bandX = rect.X - bandWidth + (rect.Width + bandWidth) * _phase;
            using var shimmer = new LinearGradientBrush(new RectangleF(bandX, rect.Y, bandWidth, rect.Height),
                Color.FromArgb(0, 255, 255, 255), Color.FromArgb(100, 255, 255, 255), 0f);
            shimmer.InterpolationColors = new ColorBlend(3)
            {
                Colors = new[] { Color.FromArgb(0, 255, 255, 255), Color.FromArgb(92, 255, 255, 255), Color.FromArgb(0, 255, 255, 255) },
                Positions = new[] { 0f, 0.5f, 1f },
            };
            g.FillRectangle(shimmer, bandX, rect.Y, bandWidth, rect.Height);
            g.Restore(savedFill);
        }
        g.Restore(saved);
        using var border = new Pen(Color.FromArgb(21, 33, 51), S(1));
        g.DrawPath(border, trackPath);
    }

    private void DrawAnimatedIcon(Graphics g, RectangleF area)
    {
        var center = new PointF(area.X + area.Width / 2f, area.Y + area.Height / 2f);
        var radius = area.Width * 0.46f;
        using (var ring = new Pen(Color.FromArgb(36, 52, 76), S(4)))
            g.DrawEllipse(ring, center.X - radius, center.Y - radius, radius * 2, radius * 2);
        using (var arc = new Pen(Accent, S(4)) { StartCap = LineCap.Round, EndCap = LineCap.Round })
            g.DrawArc(arc, center.X - radius, center.Y - radius, radius * 2, radius * 2,
                -90f + _phase * 360f, _state == DialogState.Completed ? 290f : 105f);
        var logoSize = area.Width * 0.70f;
        DrawLogo(g, new RectangleF(center.X - logoSize / 2f, center.Y - logoSize / 2f, logoSize, logoSize));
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
        var dotRadius = rect.Width * 2.6f / 48f;
        var d1 = Map(31, 13.8f);
        var d2 = Map(16, 35);
        g.FillEllipse(dot, d1.X - dotRadius, d1.Y - dotRadius, dotRadius * 2, dotRadius * 2);
        g.FillEllipse(dot, d2.X - dotRadius, d2.Y - dotRadius, dotRadius * 2, dotRadius * 2);
    }

    private void LayoutControls()
    {
        if (_primaryButton is null) return;
        _primaryButton.Size = new Size(I(150), I(42));
        _primaryButton.Location = new Point(Width - I(30) - _primaryButton.Width, Height - I(30) - _primaryButton.Height);
        _secondaryButton.Size = new Size(I(112), I(42));
        _secondaryButton.Location = new Point(_primaryButton.Left - I(12) - _secondaryButton.Width, _primaryButton.Top);
        _closeButton.Size = new Size(I(30), I(30));
        _closeButton.Location = new Point(Width - I(18) - _closeButton.Width, I(16));
        _minimizeButton.Size = new Size(I(30), I(30));
        _minimizeButton.Location = new Point(_closeButton.Left - I(8) - _minimizeButton.Width, I(16));
    }

    private void OnPrimaryClicked()
    {
        if (_state == DialogState.Prompt || _state == DialogState.Error) StartUpdate();
    }

    private void OnSecondaryClicked()
    {
        switch (_state)
        {
            case DialogState.Prompt:
            case DialogState.Error:
                Close();
                break;
            case DialogState.Updating:
                CancelUpdate();
                break;
        }
    }

    private void OnCloseClicked()
    {
        if (_state == DialogState.Updating) CancelUpdate();
        else if (_state == DialogState.Prompt || _state == DialogState.Error) Close();
    }

    private void StartUpdate()
    {
        _cts?.Dispose();
        _cts = new CancellationTokenSource();
        _cancelling = false;
        _state = DialogState.Updating;
        _status = "Скачиваем обновление…";
        _detail = "Подключаемся к GitHub…";
        _indeterminate = true;
        _progress = 0f;
        _received = 0;
        _total = _release.Size;
        UpdateControls();
        StartTimer();
        Invalidate();
        UpdateRequested?.Invoke(this, EventArgs.Empty);
    }

    private void CancelUpdate()
    {
        if (_state != DialogState.Updating || _cancelling) return;
        _cancelling = true;
        _status = "Отменяем загрузку…";
        _detail = "Подождите…";
        _secondaryButton.Enabled = false;
        Invalidate();
        _cts?.Cancel();
    }

    /// <summary>Called by the host when a fresh download chunk has arrived.</summary>
    public void SetProgress(UpdateDownloadProgress progress)
    {
        if (IsDisposed || _state != DialogState.Updating || _cancelling) return;
        _received = Math.Max(0, progress.ReceivedBytes);
        _total = progress.TotalBytes > 0 ? progress.TotalBytes : _release.Size;
        _indeterminate = _total <= 0;
        _progress = _total > 0 ? Math.Clamp(_received / (float)_total, 0f, 1f) : 0f;
        _status = "Скачиваем обновление…";
        _detail = _total > 0
            ? $"{_received / 1048576.0:0.0} из {_total / 1048576.0:0.0} МБ"
            : $"{_received / 1048576.0:0.0} МБ";
        Invalidate();
    }

    /// <summary>Switches to an indeterminate stage (hashing, preparing updater).</summary>
    public void SetStatus(string status, bool indeterminate, string detail = "")
    {
        if (IsDisposed || _state != DialogState.Updating) return;
        _status = status;
        _detail = detail;
        _indeterminate = indeterminate;
        if (indeterminate) _progress = 0f;
        Invalidate();
    }

    public void ShowError(string message)
    {
        if (IsDisposed) return;
        _state = DialogState.Error;
        _error = string.IsNullOrWhiteSpace(message) ? "Неизвестная ошибка" : message;
        _cancelling = false;
        _cts?.Dispose();
        _cts = null;
        StopTimer();
        UpdateControls();
        Invalidate();
    }

    public void SetCompleted()
    {
        if (IsDisposed) return;
        _state = DialogState.Completed;
        UpdateLaunched = true;
        _cancelling = false;
        UpdateControls();
        StartTimer();
        Invalidate();
    }

    public void CloseFromHost()
    {
        _allowClose = true;
        Close();
    }

    private void UpdateControls()
    {
        switch (_state)
        {
            case DialogState.Prompt:
                _primaryButton.Visible = true;
                _primaryButton.Text = "Обновить";
                _primaryButton.Enabled = true;
                _secondaryButton.Visible = true;
                _secondaryButton.Text = "Позже";
                _secondaryButton.Enabled = true;
                AcceptButton = _primaryButton;
                break;
            case DialogState.Updating:
                _primaryButton.Visible = false;
                _primaryButton.Enabled = false;
                _secondaryButton.Visible = true;
                _secondaryButton.Text = "Отмена";
                _secondaryButton.Enabled = !_cancelling;
                AcceptButton = null;
                break;
            case DialogState.Error:
                _primaryButton.Visible = true;
                _primaryButton.Text = "Повторить";
                _primaryButton.Enabled = true;
                _secondaryButton.Visible = true;
                _secondaryButton.Text = "Закрыть";
                _secondaryButton.Enabled = true;
                AcceptButton = _primaryButton;
                break;
            case DialogState.Completed:
                _primaryButton.Visible = false;
                _primaryButton.Enabled = false;
                _secondaryButton.Visible = false;
                _secondaryButton.Enabled = false;
                AcceptButton = null;
                break;
        }
    }

    private void StartTimer()
    {
        if (!_timer.Enabled) _timer.Start();
    }

    private void StopTimer() => _timer.Stop();

    private static float EaseInOut(float t)
    {
        var v = Math.Clamp(t, 0f, 1f);
        return v * v * (3f - 2f * v);
    }

    private static string SizeInMb(long bytes) => $"{bytes / 1048576.0:0.0} МБ";

    private static GraphicsPath RoundedRect(RectangleF rect, float radius)
    {
        var path = new GraphicsPath();
        if (rect.Width <= 0f || rect.Height <= 0f || radius <= 0f) return path;
        var diameter = Math.Min(radius * 2f, Math.Min(rect.Width, rect.Height));
        var r = diameter / 2f;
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
            _timer.Stop();
            _timer.Dispose();
            _cts?.Dispose();
            _fontBrand.Dispose();
            _fontBrandSub.Dispose();
            _fontTitle.Dispose();
            _fontSubtitle.Dispose();
            _fontBody.Dispose();
            _fontSmall.Dispose();
            _fontButton.Dispose();
            _fontStatus.Dispose();
            _fontPercent.Dispose();
            _fontPill.Dispose();
            _fontArrow.Dispose();
            _primaryButton.Dispose();
            _secondaryButton.Dispose();
            _closeButton.Dispose();
            _minimizeButton.Dispose();
        }
        base.Dispose(disposing);
    }

    private sealed class RoundedButton : Button
    {
        private bool _hover;
        private bool _pressed;
        public bool Primary { get; set; }
        public bool CloseStyle { get; set; }
        public Color SurfaceColor { get; set; } = Color.FromArgb(10, 16, 27);

        public RoundedButton()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint |
                     ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            BackColor = Color.FromArgb(10, 16, 27);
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
        protected override void OnEnabledChanged(EventArgs e) { Invalidate(); base.OnEnabledChanged(e); }

        private float ButtonRadius()
        {
            var scale = Math.Max(1f, DeviceDpi / 96f);
            return Math.Min(CloseStyle ? Height / 2f : 12f * scale, Height / 2f);
        }

        protected override void OnPaintBackground(PaintEventArgs e)
        {
            using var brush = new SolidBrush(SurfaceColor);
            e.Graphics.FillRectangle(brush, ClientRectangle);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            // Clear the full rectangular surface first; the rounded corners then
            // show this solid colour instead of anything left by the parent paint.
            using (var backdrop = new SolidBrush(SurfaceColor))
                g.FillRectangle(backdrop, ClientRectangle);
            var rect = new RectangleF(0, 0, Width - 1, Height - 1);
            var radius = Math.Min(ButtonRadius(), rect.Height / 2f);
            var scale = Math.Max(1f, g.DpiX / 96f);
            using var path = RoundedRect(rect, radius);

            if (CloseStyle)
            {
                if (_hover || _pressed)
                {
                    using var hoverBrush = new SolidBrush(Color.FromArgb(24, 38, 59));
                    g.FillPath(hoverBrush, path);
                }
                TextRenderer.DrawText(g, Text, Font, ClientRectangle,
                    _hover ? TextPrimary : TextDim,
                    TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
                return;
            }

            Color fill, text;
            if (!Enabled)
            {
                fill = Color.FromArgb(38, 48, 66);
                text = Color.FromArgb(111, 125, 147);
            }
            else if (Primary)
            {
                fill = _pressed ? Color.FromArgb(222, 148, 39) : _hover ? Color.FromArgb(255, 188, 84) : Accent;
                text = Color.FromArgb(25, 18, 8);
            }
            else
            {
                fill = _pressed ? Color.FromArgb(22, 35, 55) : _hover ? Color.FromArgb(31, 48, 74) : Color.FromArgb(23, 36, 56);
                text = _hover ? TextPrimary : Color.FromArgb(221, 231, 244);
            }
            using (var fillBrush = new SolidBrush(fill))
                g.FillPath(fillBrush, path);
            using (var border = new Pen(Primary ? Color.FromArgb(0, 0, 0, 0) : Color.FromArgb(44, 63, 91), scale))
            {
                if (!Primary || !Enabled) g.DrawPath(border, path);
            }
            TextRenderer.DrawText(g, Text, Font, ClientRectangle, text,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        }
    }
}
