#pragma once
#include <vector>
#include <mutex>
#include <string>

#include "sources/content_source.h"

class ID3D11Texture2D;
class ID3D11DeviceContext;

enum class screen_type_t : uint8_t {
	GPS = 1,
	DASHBOARD,
	CUSTOM
};

struct screen_t
{
	screen_type_t type{};

	std::string original_texture; // /vehicle/truck/share/gps.tobj
	std::string override_texture; // /home/PrismTextureStreamer/gps.tobj

	uint32_t override_texture_size_w{}; // 64
	uint32_t override_texture_size_h{}; // 2048

	void* source_application_hwnd{};
	std::string source_application_name;
	std::string source_application_display_name;
	std::unique_ptr<IContentSource> source;
	std::vector<uint8_t> frameScratch;
	bool legacyCapture = false;
	bool flipVertical = true;

	// RouteDeck additions.
	// auto_managed: screen was registered by autoconfig and its source is attached/reconnected there.
	// replace_without_source: the texture path may be redirected even before a capture source exists
	//   (only while RouteDeck.exe is running), so the live texture is bound at load time and a source
	//   can be attached later.
	// pending_override_binds: number of .tobj path redirections that have not yet produced their
	//   CreateTexture2D call. One redirection normally yields one texture; there may be several per
	//   screen when aliases (e.g. /video/gps.tobj) are configured.
	bool auto_managed = false;
	bool replace_without_source = false;
	int pending_override_binds = 0;

	// Extra .tobj paths that resolve to the same live screen. On the Scania S (ETS2 1.62) the tablet
	// standby/placeholder material is "/video/gps.tobj" while the navigation screen itself is
	// "/vehicle/truck/share/gps.tobj"; both are redirected to override_texture.
	std::vector<std::string> original_texture_aliases;

	struct live_texture_t
	{
		ID3D11Texture2D* texture{};
		ID3D11Texture2D* workerTexture{};
		ID3D11DeviceContext* context{};
		uint32_t width{};
		uint32_t height{};
	};
	// Every texture created from our redirected .tobj gets rewritten to a dynamic RGBA texture of the
	// target size and receives the captured frames. Normally one, with aliases several.
	std::vector<live_texture_t> liveTextures;

	uint8_t framerate = 30; // Framerate of source, can actually be updated live

	// Target live texture size
	uint32_t targetLiveTextureWidth = 1920;
	uint32_t targetLiveTextureHeight = 1080;

};

inline std::atomic<bool> g_screen_source_creation_in_progress{}; // Mainly for WGC to prevent deadlock on create texture 2d
inline std::mutex g_screens_mutex;
inline std::vector<screen_t> g_screens;
