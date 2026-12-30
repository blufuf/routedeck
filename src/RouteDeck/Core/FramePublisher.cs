using System.Drawing;
using System.Drawing.Imaging;
using System.IO.MemoryMappedFiles;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;

namespace RouteDeck.Core;

/// <summary>
/// Publishes the WebView2 interface into a small named shared-memory ring so the ETS 2 bridge can
/// mirror it even while the RouteDeck window is minimized or Windows Graphics Capture is unavailable.
/// Contract (see native\REPORT.md §10.5): Local\RouteDeckFrames, 64-byte little-endian header, then
/// two 1280x720 BGRA8 top-down slots. Slot number is latestFrame % 2 (sequence starts at 1).
/// </summary>
public sealed class FramePublisher : IDisposable
{
    public const string MappingName = @"Local\RouteDeckFrames";
    public const int Width = 1280;
    public const int Height = 720;
    public const int Stride = Width * 4;
    public const int SlotSize = Stride * Height;
    public const int HeaderSize = 64;
    public const long MappingSize = HeaderSize + 2L * SlotSize;

    private readonly MemoryMappedFile _file;
    private readonly MemoryMappedViewAccessor _view;
    private readonly byte[] _scratch = new byte[SlotSize];
    private unsafe byte* _base;
    private long _sequence;
    private bool _disposed;
    private int _inactiveLogged;

    public long FramesPublished => _sequence;
    public bool IsDisposed => _disposed;

    public unsafe FramePublisher()
    {
        _file = MemoryMappedFile.CreateOrOpen(MappingName, MappingSize, MemoryMappedFileAccess.ReadWrite);
        _view = _file.CreateViewAccessor(0, MappingSize, MemoryMappedFileAccess.ReadWrite);
        byte* pointer = null;
        _view.SafeMemoryMappedViewHandle.AcquirePointer(ref pointer);
        _base = pointer + _view.PointerOffset;
        new Span<byte>(_base, HeaderSize).Clear();
        WriteU32(0, 0x52464452);              // 'RDFR'
        WriteU32(4, 1);                        // version
        WriteU32(8, Width);
        WriteU32(12, Height);
        WriteU32(16, 1);                       // format: BGRA8 top-down
        WriteU32(20, Stride);
        WriteU32(24, 2);                       // slots
        WriteU32(28, HeaderSize);
        *(ulong*)(_base + 32) = (ulong)SlotSize;
        *(ulong*)(_base + 40) = 0;             // latestFrame
        *(ulong*)(_base + 48) = (ulong)Environment.TickCount64;
        WriteU32(56, 1);                       // no frame yet
        WriteU32(60, (uint)Environment.ProcessId);
    }

    private unsafe void WriteU32(int offset, uint value) => *(uint*)(_base + offset) = value;

    /// <summary>Captures the WebView2 surface, converts the PNG preview to BGRA and publishes it.</summary>
    public async Task<bool> CaptureAsync(CoreWebView2 core, bool inactive, CancellationToken ct = default)
    {
        if (_disposed) return false;
        if (inactive)
        {
            MarkInactive();
            return false;
        }

        using var stream = new MemoryStream(256 * 1024);
        await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream).ConfigureAwait(true);
        if (_disposed) return false;
        stream.Position = 0;
        using var bitmap = new Bitmap(stream);
        if (bitmap.Width != Width || bitmap.Height != Height)
        {
            // The window was resized/maximized. Keep the last valid 1280x720 frame for the cabin
            // mirror; WGC handles the live resized window in this case.
            MarkInactive();
            return false;
        }

        var data = bitmap.LockBits(new Rectangle(0, 0, Width, Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            if (data.Stride == Stride)
            {
                Marshal.Copy(data.Scan0, _scratch, 0, SlotSize);
            }
            else
            {
                for (var y = 0; y < Height; y++)
                    Marshal.Copy(data.Scan0 + y * data.Stride, _scratch, y * Stride, Stride);
            }
        }
        finally
        {
            bitmap.UnlockBits(data);
        }
        Publish();
        return true;
    }

    private unsafe void Publish()
    {
        if (_disposed) return;
        var next = _sequence + 1;
        var slot = (int)(next % 2);
        var destination = _base + HeaderSize + (long)slot * SlotSize;
        fixed (byte* source = _scratch)
        {
            Buffer.MemoryCopy(source, destination, SlotSize, SlotSize);
        }
        *(ulong*)(_base + 48) = (ulong)Environment.TickCount64;
        WriteU32(56, 0);
        // Release store: readers that observe the new sequence may safely copy the fully written slot.
        Interlocked.Exchange(ref *(long*)(_base + 40), next);
        _sequence = next;
        if (_inactiveLogged > 0) Log.Info("Shared-memory кадры снова публикуются.");
        _inactiveLogged = 0;
    }

    public unsafe void MarkInactive()
    {
        if (_disposed) return;
        *(ulong*)(_base + 48) = (ulong)Environment.TickCount64;
        WriteU32(56, 1);
        if (Interlocked.Exchange(ref _inactiveLogged, 1) == 0)
            Log.Info("Shared-memory кадры: окно свёрнуто/изменён размер, используется последний валидный кадр.");
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        try
        {
            unsafe
            {
                if (_base != null)
                {
                    WriteU32(56, 1);
                    *(ulong*)(_base + 48) = (ulong)Environment.TickCount64;
                }
            }
        }
        catch { /* ignore */ }
        try { _view.SafeMemoryMappedViewHandle.ReleasePointer(); } catch { /* ignore */ }
        try { _view.Dispose(); } catch { /* ignore */ }
        try { _file.Dispose(); } catch { /* ignore */ }
    }
}
