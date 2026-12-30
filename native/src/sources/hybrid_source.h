// RouteDeckBridge - hybrid screen source:
//   1. shared-memory frames published by the RouteDeck app (primary; works while the app window is
//      visible, covered or minimized),
//   2. window capture of the app window (WGC by default, GDI PrintWindow for legacy=1) as fallback when
//      the shared-memory mapping is missing/empty or its frames stopped being updated (>~2 s without
//      the publisher's idle flag).
#pragma once

#include "content_source.h"

#include <memory>

namespace sources {

// hwnd is the RouteDeck window the WGC/GDI fallback captures; it may be null (shared memory only).
std::unique_ptr<IContentSource> CreateHybridSource(HWND hwnd, const char* window_title, bool legacy_capture, uint8_t fps);

} // namespace sources
