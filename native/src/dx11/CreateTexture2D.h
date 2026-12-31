#pragma once

struct screen_t;

namespace dx11::create_texture_2d {
	bool init();
	void shutdown();
	// Releases all live textures held for this screen (call before erasing/clearing the screen).
	void release_live_textures(screen_t& screen);
}
