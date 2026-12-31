#pragma once
#include <d3d11.h>

#include "present.h"
#include "CreateTexture2D.h"

#pragma comment(lib, "d3d11.lib")

namespace dx11 {
	inline bool init()
	{
		// Only the texture hook is ours. Present/ImGui hooks caused conflicts
		// with DXGI wrappers and other mods, so they are not installed.
		return create_texture_2d::init();
	}

	inline void shutdown()
	{
		create_texture_2d::shutdown();
	}
}
