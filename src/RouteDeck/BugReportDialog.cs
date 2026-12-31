using System.Drawing.Drawing2D;
using System.IO.Compression;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;

namespace RouteDeck.Core;

/// <summary>
/// RouteDeck-styled bug report window. It reads the ETS 2 game log and the
/// RouteDeck log automatically, optionally adds user files, packs everything
/// into a ZIP and emails it to the RouteDeck support inbox via SMTP.
/// </summary>
public sealed class BugReportDialog : Form
{
    private const int WmNcLButtonDown = 0x00A1;
    private const int HtCaption = 0x0002;

    private static readonly Color BgTop = Color.FromArgb(13, 22, 38);
    private static readonly Color BgBottom = Color.FromArgb(8, 13, 22);
    private static readonly Color Field = Color.FromArgb(17, 27, 43);
    private static readonly Color TextPrimary = Color.FromArgb(244, 247, 251);
    private static readonly Color TextMuted = Color.FromArgb(146, 159, 180);
    private static readonly Color TextDim = Color.FromArgb(98, 113, 137);
    private static readonly Color Accent = Color.FromArgb(243, 168, 59);
    private static readonly Color AccentSoft = Color.FromArgb(255, 196, 80);
    private static readonly Color Border = Color.FromArgb(36, 52, 76);
    private static readonly Color ErrorColor = Color.FromArgb(255, 139, 126);

    private readonly AppPaths _paths;
    private readonly string _gameLogPath;
    private readonly string _appLogPath;
    private readonly float _scale;
    private readonly List<string> _extraFiles = new();

    private readonly TextBox _details;
    private readonly DarkCheckBox _gameLogCheck;
    private readonly DarkCheckBox _appLogCheck;
    private readonly Label _gameLogInfo;
    private readonly Label _appLogInfo;
    private readonly Label _extraInfo;
    private readonly Label _status;
    private readonly BugButton _attachButton;
    private readonly BugButton _sendButton;
    private readonly BugButton _cancelButton;
    private readonly BugButton _closeButton;

    private readonly Font _fontBrand;
    private readonly Font _fontBrandSub;
    private readonly Font _fontTitle;
    private readonly Font _fontSubtitle;
    private readonly Font _fontBody;
    private readonly Font _fontSmall;
    private readonly Font _fontButton;
    private readonly Font _fontLabel;
    private readonly Font _fontClose;

    private bool _sending;
    private bool _sent;

    public BugReportDialog(AppPaths paths)
    {
        _paths = paths;
        var docsGameLog = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
            "Euro Truck Simulator 2", "game.log.txt");
        var localGameLog = Path.Combine(paths.GameDir, "game.log.txt");
        _gameLogPath = File.Exists(docsGameLog) ? docsGameLog : localGameLog;
        _appLogPath = Path.Combine(paths.LogDir, "route-deck.log");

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
        Text = "RouteDeck — сообщить о баге";

        using (var graphics = CreateGraphics())
            _scale = Math.Max(1f, graphics.DpiX / 96f);
        ClientSize = new Size(I(660), I(700));
        MinimumSize = ClientSize;
        MaximumSize = ClientSize;

        _fontBrand = new Font("Segoe UI Semibold", 11.5f, FontStyle.Regular, GraphicsUnit.Point);
        _fontBrandSub = new Font("Segoe UI", 8f, FontStyle.Regular, GraphicsUnit.Point);
        _fontTitle = new Font("Segoe UI Semibold", 20f, FontStyle.Regular, GraphicsUnit.Point);
        _fontSubtitle = new Font("Segoe UI", 10.5f, FontStyle.Regular, GraphicsUnit.Point);
        _fontBody = new Font("Segoe UI", 10.5f, FontStyle.Regular, GraphicsUnit.Point);
        _fontSmall = new Font("Segoe UI", 8.5f, FontStyle.Regular, GraphicsUnit.Point);
        _fontButton = new Font("Segoe UI Semibold", 10f, FontStyle.Regular, GraphicsUnit.Point);
        _fontLabel = new Font("Segoe UI Semibold", 10.5f, FontStyle.Regular, GraphicsUnit.Point);
        _fontClose = new Font("Segoe UI", 10f, FontStyle.Regular, GraphicsUnit.Point);

        _details = new TextBox
        {
            Multiline = true,
            AcceptsReturn = true,
            ScrollBars = ScrollBars.Vertical,
            BorderStyle = BorderStyle.FixedSingle,
            BackColor = Field,
            ForeColor = TextPrimary,
            Font = _fontBody,
            MaxLength = 4000,
            PlaceholderText = "Например: на развязке навигатор не показал съезд…",
            TabIndex = 0,
        };

        _gameLogCheck = new DarkCheckBox
        {
            Text = "Лог игры (game.log)",
            Font = _fontBody,
            TabIndex = 1,
        };
        _appLogCheck = new DarkCheckBox
        {
            Text = "Лог RouteDeck (route-deck.log)",
            Font = _fontBody,
            TabIndex = 2,
        };
        _gameLogInfo = InfoLabel();
        _appLogInfo = InfoLabel();
        _extraInfo = InfoLabel();
        _status = InfoLabel();
        _status.Font = _fontSmall;
        _status.ForeColor = TextMuted;

        _attachButton = new BugButton
        {
            Text = "Добавить файл…",
            Font = _fontButton,
            SurfaceColor = Color.FromArgb(9, 15, 25),
            TabIndex = 3,
        };
        _sendButton = new BugButton
        {
            Text = "Отправить",
            Font = _fontButton,
            Primary = true,
            SurfaceColor = Color.FromArgb(9, 15, 25),
            TabIndex = 4,
        };
        _cancelButton = new BugButton
        {
            Text = "Отмена",
            Font = _fontButton,
            SurfaceColor = Color.FromArgb(10, 16, 27),
            TabIndex = 5,
        };
        _closeButton = new BugButton
        {
            Text = "✕",
            Font = _fontClose,
            CloseStyle = true,
            SurfaceColor = Color.FromArgb(10, 17, 29),
            TabStop = false,
            TabIndex = 6,
        };

        Controls.AddRange(new Control[]
        {
            _details, _gameLogCheck, _appLogCheck, _gameLogInfo, _appLogInfo,
            _extraInfo, _status, _attachButton, _sendButton, _cancelButton, _closeButton,
        });

        _attachButton.Click += (_, _) => ChooseFiles();
        _sendButton.Click += (_, _) =>
        {
            SendReport();
        };
        _cancelButton.Click += (_, _) => Close();
        _closeButton.Click += (_, _) => Close();

        var gameExists = File.Exists(_gameLogPath);
        _gameLogCheck.Checked = gameExists;
        _gameLogCheck.Enabled = gameExists;
        _gameLogInfo.Text = gameExists ? DescribeFile(_gameLogPath) : "файл не найден";
        _gameLogInfo.ForeColor = gameExists ? TextMuted : ErrorColor;
        var appExists = File.Exists(_appLogPath);
        _appLogCheck.Checked = appExists;
        _appLogCheck.Enabled = appExists;
        _appLogInfo.Text = appExists ? DescribeFile(_appLogPath) : "файл не найден";
        _appLogInfo.ForeColor = appExists ? TextMuted : ErrorColor;
        UpdateExtraInfo();
        _status.Text = "Логи могут содержать пути и имя пользователя — снимите лишние вложения перед отправкой.";

        UpdateControls();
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
        _details.Focus();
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
        if (e.KeyCode == Keys.Escape) Close();
        if (e.KeyCode == Keys.Enter && e.Control)
        {
            e.Handled = true;
            if (!_sent) SendReport();
        }
    }

    protected override void OnPaintBackground(PaintEventArgs e)
    {
        using var brush = new LinearGradientBrush(ClientRectangle, BgTop, BgBottom, 45f);
        e.Graphics.FillRectangle(brush, ClientRectangle);
        using var glow = new GraphicsPath();
        glow.AddEllipse(S(-60), S(5), S(250), S(240));
        using var pathBrush = new PathGradientBrush(glow)
        {
            CenterColor = Color.FromArgb(30, Accent),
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

        DrawLogo(g, new RectangleF(S(26), S(17), S(32), S(32)));
        TextRenderer.DrawText(g, "RouteDeck", _fontBrand, new Point(I(68), I(14)), TextPrimary,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        TextRenderer.DrawText(g, "Обратная связь", _fontBrandSub, new Point(I(69), I(39)), TextDim,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        using (var separator = new Pen(Color.FromArgb(27, 42, 64), S(1)))
            g.DrawLine(separator, S(26), S(64), Width - S(26), S(64));

        TextRenderer.DrawText(g, "Сообщить о баге", _fontTitle, new Point(I(30), I(78)), TextPrimary,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        TextRenderer.DrawText(g, "Опишите, что случилось. Логи и диагностика приложатся к отчёту.",
            _fontSubtitle, new Point(I(32), I(119)), TextMuted,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);

        TextRenderer.DrawText(g, "Что случилось?", _fontLabel, new Point(I(30), I(156)), TextPrimary,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        TextRenderer.DrawText(g, "Что приложить", _fontLabel, new Point(I(30), I(342)), TextPrimary,
            TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        TextRenderer.DrawText(g, "Отчёт автоматически отправится на почту поддержки RouteDeck\nвместе с ZIP-архивом логов и вложений.",
            _fontSmall, new Rectangle(I(30), I(484), I(600), I(42)), TextDim,
            TextFormatFlags.NoPadding | TextFormatFlags.WordBreak);

        // Rounded frame around the multiline feedback field.
        using var fieldFrame = RoundedRect(new RectangleF(S(29), S(183), S(602), S(148)), S(10));
        using var fieldPen = new Pen(Border, S(1));
        g.DrawPath(fieldPen, fieldFrame);
    }

    private void LayoutControls()
    {
        if (_details is null) return;
        _details.Location = new Point(I(36), I(190));
        _details.Size = new Size(I(588), I(132));
        _gameLogCheck.Location = new Point(I(30), I(368));
        _gameLogCheck.Size = new Size(I(310), I(26));
        _gameLogInfo.Location = new Point(I(360), I(369));
        _gameLogInfo.Size = new Size(I(270), I(22));
        _appLogCheck.Location = new Point(I(30), I(398));
        _appLogCheck.Size = new Size(I(340), I(26));
        _appLogInfo.Location = new Point(I(385), I(399));
        _appLogInfo.Size = new Size(I(245), I(22));
        _attachButton.Location = new Point(I(30), I(434));
        _attachButton.Size = new Size(I(156), I(36));
        _extraInfo.Location = new Point(I(200), I(441));
        _extraInfo.Size = new Size(I(430), I(22));
        _status.Location = new Point(I(30), I(530));
        _status.Size = new Size(I(600), I(82));
        _sendButton.Size = new Size(I(160), I(44));
        _sendButton.Location = new Point(Width - I(30) - _sendButton.Width, Height - I(30) - _sendButton.Height);
        _cancelButton.Size = new Size(I(112), I(44));
        _cancelButton.Location = new Point(_sendButton.Left - I(12) - _cancelButton.Width, _sendButton.Top);
        _closeButton.Size = new Size(I(30), I(30));
        _closeButton.Location = new Point(Width - I(18) - _closeButton.Width, I(16));
    }

    private void UpdateControls()
    {
        _sendButton.Enabled = !_sending && !_sent;
        _cancelButton.Enabled = !_sending;
        _attachButton.Enabled = !_sending && !_sent;
        _details.ReadOnly = _sent;
        _gameLogCheck.Enabled = !_sent && File.Exists(_gameLogPath);
        _appLogCheck.Enabled = !_sent && File.Exists(_appLogPath);
    }

    private void ChooseFiles()
    {
        using var dialog = new OpenFileDialog
        {
            Multiselect = true,
            Title = "Приложить файл к отчёту",
            Filter = "Логи, скриншоты и архивы|*.log;*.txt;*.png;*.jpg;*.jpeg;*.webp;*.zip;*.json|Все файлы|*.*",
        };
        if (dialog.ShowDialog(this) != DialogResult.OK) return;
        foreach (var file in dialog.FileNames)
        {
            if (!_extraFiles.Contains(file, StringComparer.OrdinalIgnoreCase))
                _extraFiles.Add(file);
        }
        UpdateExtraInfo();
    }

    private void UpdateExtraInfo()
    {
        if (_extraFiles.Count == 0)
        {
            _extraInfo.Text = "дополнительные файлы не выбраны";
            _extraInfo.ForeColor = TextDim;
            return;
        }
        var names = _extraFiles.Select(Path.GetFileName).Where(n => !string.IsNullOrWhiteSpace(n)).ToArray();
        _extraInfo.Text = names.Length <= 2 ? string.Join(", ", names) : $"{names[0]}, {names[1]} + ещё {names.Length - 2}";
        _extraInfo.ForeColor = TextMuted;
    }

    private async void SendReport()
    {
        if (_sending || _sent) return;
        var description = _details.Text.Trim();
        if (description.Length < 5)
        {
            _status.Text = "Опишите, что случилось — хотя бы одно короткое предложение.";
            _status.ForeColor = ErrorColor;
            _details.Focus();
            return;
        }
        var mailSettings = BugReportMailSettings.Load();
        if (mailSettings is null)
        {
            _status.Text = "Отправка багрепортов не настроена в этой сборке.";
            _status.ForeColor = ErrorColor;
            return;
        }

        _sending = true;
        UpdateControls();
        UseWaitCursor = true;
        string? zipPath = null;
        try
        {
            var reportsDir = Path.Combine(_paths.DataDir, "reports");
            Directory.CreateDirectory(reportsDir);
            var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");
            var tempDir = Path.Combine(reportsDir, "bug-" + stamp);
            if (Directory.Exists(tempDir)) Directory.Delete(tempDir, true);
            Directory.CreateDirectory(tempDir);
            zipPath = Path.Combine(reportsDir, "RouteDeck-bug-" + stamp + ".zip");
            if (File.Exists(zipPath)) File.Delete(zipPath);

            var attached = new List<string>();
            if (_gameLogCheck.Checked && File.Exists(_gameLogPath))
            {
                File.Copy(_gameLogPath, Path.Combine(tempDir, "game.log"), true);
                attached.Add("game.log");
            }
            if (_appLogCheck.Checked && File.Exists(_appLogPath))
            {
                File.Copy(_appLogPath, Path.Combine(tempDir, "route-deck.log"), true);
                attached.Add("route-deck.log");
            }
            var usedNames = new HashSet<string>(attached, StringComparer.OrdinalIgnoreCase) { "report.txt" };
            foreach (var file in _extraFiles)
            {
                if (!File.Exists(file)) continue;
                var name = Path.GetFileName(file);
                if (string.IsNullOrWhiteSpace(name)) continue;
                var unique = name;
                var n = 2;
                while (!usedNames.Add(unique)) unique = $"{Path.GetFileNameWithoutExtension(name)}-{n++}{Path.GetExtension(name)}";
                File.Copy(file, Path.Combine(tempDir, unique), true);
                attached.Add(unique);
            }

            var report = new StringBuilder();
            report.AppendLine("RouteDeck bug report");
            report.AppendLine("Date: " + DateTimeOffset.Now.ToString("yyyy-MM-dd HH:mm:ss zzz"));
            report.AppendLine("RouteDeck: " + UpdateService.CurrentVersionText());
            report.AppendLine("OS: " + RuntimeInformation.OSDescription);
            report.AppendLine();
            report.AppendLine("What happened:");
            report.AppendLine(description);
            report.AppendLine();
            report.AppendLine("Attached files:");
            if (attached.Count == 0) report.AppendLine("(none)");
            foreach (var file in attached) report.AppendLine("- " + file);
            File.WriteAllText(Path.Combine(tempDir, "report.txt"), report.ToString(), new UTF8Encoding(true));
            ZipFile.CreateFromDirectory(tempDir, zipPath, CompressionLevel.Optimal, false);
            try { Directory.Delete(tempDir, true); } catch { /* best effort */ }

            _status.ForeColor = TextMuted;
            _status.Text = "Отправляем отчёт на почту поддержки…";
            await BugReportMailer.SendAsync(mailSettings, zipPath, "RouteDeck bug report — " + ShortTitle(description),
                BuildMailBody(description, attached, Path.GetFileName(zipPath)));

            _sent = true;
            _sending = false;
            _sendButton.Text = "Отправлено";
            _cancelButton.Text = "Закрыть";
            _status.ForeColor = AccentSoft;
            _status.Text = "Отчёт отправлен. Спасибо!";
            Log.Info("Отчёт о баге отправлен на " + mailSettings.To);
            try { if (File.Exists(zipPath)) File.Delete(zipPath); } catch { /* local copy is optional */ }
        }
        catch (Exception ex)
        {
            _sending = false;
            _status.ForeColor = ErrorColor;
            if (ex.Message.Contains("535", StringComparison.Ordinal))
            {
                _status.Text = "Не удалось отправить отчёт: почта Яндекса отклонила вход. Проверьте, что пароль приложения активен и разрешён доступ по IMAP/SMTP.";
            }
            else if (IsNetworkFailure(ex))
            {
                _status.Text = "Не удалось подключиться к почтовому серверу. Проверьте, не включён ли у вас VPN — он может блокировать отправку. Попробуйте отключить VPN и отправить отчёт ещё раз.";
            }
            else
            {
                _status.Text = "Не удалось отправить отчёт: " + ex.Message;
            }
            Log.Warn("Не удалось отправить отчёт о баге: " + ex.Message);
        }
        finally
        {
            _sending = false;
            UseWaitCursor = false;
            UpdateControls();
        }
    }

    private static bool IsNetworkFailure(Exception ex)
    {
        for (Exception? e = ex; e is not null; e = e.InnerException)
        {
            if (e is SocketException or IOException) return true;
        }
        return ex.Message.Contains("соединени", StringComparison.OrdinalIgnoreCase) ||
               ex.Message.Contains("отклик", StringComparison.OrdinalIgnoreCase) ||
               ex.Message.Contains("адрес", StringComparison.OrdinalIgnoreCase);
    }

    private static string ShortTitle(string description)
    {
        var line = description.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)
            .Select(s => s.Trim()).FirstOrDefault(s => s.Length > 0) ?? "проблема";
        if (line.Length > 72) line = line[..71].TrimEnd() + "…";
        return line;
    }

    private string BuildMailBody(string description, List<string> attached, string zipName)
    {
        var body = new StringBuilder();
        body.AppendLine("RouteDeck bug report");
        body.AppendLine();
        body.AppendLine("Что случилось:");
        body.AppendLine(description);
        body.AppendLine();
        body.AppendLine("Окружение:");
        body.AppendLine("- RouteDeck: " + UpdateService.CurrentVersionText());
        body.AppendLine("- ОС: " + RuntimeInformation.OSDescription);
        body.AppendLine("- Архив с логами: " + zipName);
        if (attached.Count > 0)
            body.AppendLine("- Файлы в архиве: " + string.Join(", ", attached));
        return body.ToString();
    }

    private static string DescribeFile(string path)
    {
        try
        {
            var info = new FileInfo(path);
            var size = info.Length >= 1048576 ? $"{info.Length / 1048576.0:0.0} МБ" : $"{Math.Max(1, info.Length / 1024)} КБ";
            return $"{size} · {info.LastWriteTime:dd.MM HH:mm}";
        }
        catch { return "есть"; }
    }

    private Label InfoLabel() => new()
    {
        AutoSize = false,
        BackColor = Color.Transparent,
        ForeColor = TextMuted,
        Font = _fontSmall,
        TextAlign = ContentAlignment.MiddleLeft,
        AutoEllipsis = true,
    };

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
            _fontTitle.Dispose();
            _fontSubtitle.Dispose();
            _fontBody.Dispose();
            _fontSmall.Dispose();
            _fontButton.Dispose();
            _fontLabel.Dispose();
            _fontClose.Dispose();
            _details.Dispose();
            _gameLogCheck.Dispose();
            _appLogCheck.Dispose();
            _gameLogInfo.Dispose();
            _appLogInfo.Dispose();
            _extraInfo.Dispose();
            _status.Dispose();
            _attachButton.Dispose();
            _sendButton.Dispose();
            _cancelButton.Dispose();
            _closeButton.Dispose();
        }
        base.Dispose(disposing);
    }

    private sealed class DarkCheckBox : CheckBox
    {
        private readonly Color _surface = Color.FromArgb(11, 18, 30);
        public DarkCheckBox()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint |
                     ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            ForeColor = TextPrimary;
            BackColor = _surface;
            FlatStyle = FlatStyle.Flat;
            Cursor = Cursors.Hand;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (var bg = new SolidBrush(_surface)) g.FillRectangle(bg, ClientRectangle);
            var size = Math.Min(18f, Height - 4f);
            var box = new RectangleF(0, (Height - size) / 2f - 0.5f, size, size);
            using var path = RoundedRect(box, 5f);
            if (Checked && Enabled)
            {
                using var fill = new SolidBrush(Accent);
                g.FillPath(fill, path);
                using var check = new Pen(Color.FromArgb(25, 18, 8), 2.2f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
                g.DrawLines(check, new[]
                {
                    new PointF(box.X + size * 0.23f, box.Y + size * 0.52f),
                    new PointF(box.X + size * 0.43f, box.Y + size * 0.72f),
                    new PointF(box.X + size * 0.80f, box.Y + size * 0.28f),
                });
            }
            else
            {
                using var fill = new SolidBrush(Color.FromArgb(19, 30, 47));
                using var border = new Pen(Enabled ? Color.FromArgb(64, 87, 118) : Color.FromArgb(37, 49, 68), 1f);
                g.FillPath(fill, path);
                g.DrawPath(border, path);
            }
            TextRenderer.DrawText(g, Text, Font, new Rectangle(new Point((int)Math.Ceiling(box.Right) + 8, 0), new Size(Math.Max(1, Width - (int)Math.Ceiling(box.Right) - 8), Height)),
                Enabled ? TextPrimary : TextDim,
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis);
        }
    }

    private sealed class BugButton : Button
    {
        private bool _hover;
        private bool _pressed;
        public bool Primary { get; set; }
        public bool CloseStyle { get; set; }
        public Color SurfaceColor { get; set; } = Color.FromArgb(10, 16, 27);

        public BugButton()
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
        protected override void OnEnabledChanged(EventArgs e) { Invalidate(); base.OnEnabledChanged(e); }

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
            using (var fillBrush = new SolidBrush(fill)) g.FillPath(fillBrush, path);
            if (!Primary)
            {
                using var border = new Pen(Color.FromArgb(44, 63, 91), scale);
                g.DrawPath(border, path);
            }
            TextRenderer.DrawText(g, Text, Font, ClientRectangle, text,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
        }
    }
}
