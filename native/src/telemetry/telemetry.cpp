#include "telemetry.h"
#include <scs_sdk/common/scssdk_telemetry_common_channels.h>
#include <scs_sdk/common/scssdk_telemetry_truck_common_channels.h>
#include <scs_sdk/common/scssdk_telemetry_common_configs.h>
#include <scs_sdk/common/scssdk_telemetry_common_gameplay_events.h>
#include "telemetry_format.h"

#include "../scs_logging.h"

// winsock2.h must come before windows.h
#include <WinSock2.h>
#include <WS2tcpip.h>
#include <Windows.h>

#include <atomic>
#include <chrono>
#include <cstring>
#include <mutex>
#include <thread>

#pragma comment(lib, "ws2_32.lib")

namespace rd::telemetry {
namespace {

using telemetry_format::Snapshot;

struct Text
{
    bool has{};
    std::string value;

    void set(const char* s)
    {
        if (!s)
            return;
        has = true;
        value = s;
    }
    void clear()
    {
        has = false;
        value.clear();
    }
};

struct State
{
    bool paused{true};
    bool driving_seen{};

    bool has_placement{};
    double x{}, y{}, z{};
    double heading_deg{};

    bool has_speed{};
    double speed_ms{};
    bool has_limit{};
    double limit_ms{};
    bool has_cruise{};
    double cruise_ms{};
    bool has_distance{};
    double distance_m{};
    bool has_time{};
    double time_s{};
    bool has_fuel{};
    double fuel_l{};
    bool has_local_scale{};
    double local_scale{};

    bool has_truck_brand{};
    std::string truck_brand;
    bool has_truck_name{};
    std::string truck_name;
    bool has_fuel_capacity{};
    double fuel_capacity_l{};

    bool job_active{};
    Text cargo;
    Text source_city, source_city_id, source_company, source_company_id;
    Text dest_city, dest_city_id, dest_company, dest_company_id;
    bool has_income{};
    unsigned long long income{};
};

State g_state;
std::mutex g_mutex;

const scs_telemetry_init_params_v101_t* g_params{};

std::thread g_thread;
std::atomic<bool> g_stop{false};
std::atomic<bool> g_running{false};

SOCKET g_socket{INVALID_SOCKET};
sockaddr_in g_address{};
int g_hz{10};

// ---------------------------------------------------------------------------
// helpers

bool numeric_value(const scs_value_t& value, double& out)
{
    switch (value.type)
    {
    case SCS_VALUE_TYPE_float: out = value.value_float.value; return true;
    case SCS_VALUE_TYPE_double: out = value.value_double.value; return true;
    case SCS_VALUE_TYPE_u32: out = value.value_u32.value; return true;
    case SCS_VALUE_TYPE_s32: out = value.value_s32.value; return true;
    case SCS_VALUE_TYPE_u64: out = static_cast<double>(value.value_u64.value); return true;
    case SCS_VALUE_TYPE_s64: out = static_cast<double>(value.value_s64.value); return true;
    default: return false;
    }
}

void clear_job_locked()
{
    g_state.job_active = false;
    g_state.cargo.clear();
    g_state.source_city.clear();
    g_state.source_city_id.clear();
    g_state.source_company.clear();
    g_state.source_company_id.clear();
    g_state.dest_city.clear();
    g_state.dest_city_id.clear();
    g_state.dest_company.clear();
    g_state.dest_company_id.clear();
    g_state.has_income = false;
    g_state.income = 0;
}

void clear_truck_locked()
{
    g_state.has_truck_brand = false;
    g_state.truck_brand.clear();
    g_state.has_truck_name = false;
    g_state.truck_name.clear();
    g_state.has_fuel_capacity = false;
    g_state.fuel_capacity_l = 0;
}

void clear_all_locked()
{
    g_state = State{};
}

// ---------------------------------------------------------------------------
// channel callbacks (all run on game threads; only touch g_state under g_mutex)

SCSAPI_VOID on_world_placement(const scs_string_t, const scs_u32_t, const scs_value_t* const value, const scs_context_t)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    if (!value || value->type != SCS_VALUE_TYPE_dplacement)
    {
        g_state.has_placement = false;
        return;
    }
    const scs_value_dplacement_t& placement = value->value_dplacement;
    g_state.has_placement = true;
    g_state.x = placement.position.x;
    g_state.y = placement.position.y;
    g_state.z = placement.position.z;
    // SDK: heading is stored in unit range <0,1) corresponding to <0,360), 0 = north (forward).
    g_state.heading_deg = static_cast<double>(placement.orientation.heading) * 360.0;
    if (!g_state.paused)
        g_state.driving_seen = true;
}

#define RD_FLOAT_CHANNEL(callback_name, state_field, has_field)                                    \
    SCSAPI_VOID callback_name(const scs_string_t, const scs_u32_t, const scs_value_t* const value, \
                              const scs_context_t)                                                 \
    {                                                                                              \
        std::lock_guard<std::mutex> lock(g_mutex);                                                 \
        if (!value || value->type != SCS_VALUE_TYPE_float)                                         \
        {                                                                                          \
            g_state.has_field = false;                                                             \
            return;                                                                                \
        }                                                                                          \
        g_state.has_field = true;                                                                  \
        g_state.state_field = value->value_float.value;                                            \
    }

RD_FLOAT_CHANNEL(on_speed, speed_ms, has_speed)
RD_FLOAT_CHANNEL(on_cruise_control, cruise_ms, has_cruise)
RD_FLOAT_CHANNEL(on_fuel_amount, fuel_l, has_fuel)
RD_FLOAT_CHANNEL(on_navigation_distance, distance_m, has_distance)
RD_FLOAT_CHANNEL(on_navigation_time, time_s, has_time)
RD_FLOAT_CHANNEL(on_navigation_speed_limit, limit_ms, has_limit)
RD_FLOAT_CHANNEL(on_local_scale, local_scale, has_local_scale)

#undef RD_FLOAT_CHANNEL

// ---------------------------------------------------------------------------
// event callbacks

SCSAPI_VOID on_frame_start(const scs_event_t, const void* const, const scs_context_t)
{
    // Channel callbacks do the work; the UDP sender runs on its own thread.
}

SCSAPI_VOID on_paused(const scs_event_t, const void* const, const scs_context_t)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    g_state.paused = true;
}

SCSAPI_VOID on_started(const scs_event_t, const void* const, const scs_context_t)
{
    std::lock_guard<std::mutex> lock(g_mutex);
    g_state.paused = false;
    g_state.driving_seen = true;
}

SCSAPI_VOID on_configuration(const scs_event_t, const void* const event_info, const scs_context_t)
{
    const auto* configuration = static_cast<const scs_telemetry_configuration_t*>(event_info);
    if (!configuration || !configuration->id)
        return;

    std::lock_guard<std::mutex> lock(g_mutex);

    if (std::strcmp(configuration->id, SCS_TELEMETRY_CONFIG_truck) == 0)
    {
        // An empty attribute set means "no truck" (e.g. in the main menu): drop stale values.
        clear_truck_locked();
        for (const scs_named_value_t* attribute = configuration->attributes; attribute && attribute->name; ++attribute)
        {
            const char* name = attribute->name;
            if (attribute->value.type == SCS_VALUE_TYPE_string)
            {
                const char* text = attribute->value.value_string.value;
                if (!text)
                    continue;
                if (std::strcmp(name, "brand") == 0)
                {
                    g_state.has_truck_brand = true;
                    g_state.truck_brand = text;
                }
                else if (std::strcmp(name, "name") == 0)
                {
                    g_state.has_truck_name = true;
                    g_state.truck_name = text;
                }
            }
            else if (std::strcmp(name, "fuel.capacity") == 0)
            {
                double number = 0;
                if (numeric_value(attribute->value, number))
                {
                    g_state.has_fuel_capacity = true;
                    g_state.fuel_capacity_l = number;
                }
            }
        }
    }
    else if (std::strcmp(configuration->id, SCS_TELEMETRY_CONFIG_job) == 0)
    {
        clear_job_locked();
        // SDK: "If empty set of attributes is returned, there is no job."
        if (!configuration->attributes || !configuration->attributes[0].name)
            return;

        g_state.job_active = true;
        for (const scs_named_value_t* attribute = configuration->attributes; attribute && attribute->name; ++attribute)
        {
            const char* name = attribute->name;
            if (attribute->value.type == SCS_VALUE_TYPE_string)
            {
                const char* text = attribute->value.value_string.value;
                if (!text)
                    continue;
                if (std::strcmp(name, SCS_TELEMETRY_CONFIG_ATTRIBUTE_cargo) == 0) g_state.cargo.set(text);
                else if (std::strcmp(name, SCS_TELEMETRY_CONFIG_ATTRIBUTE_source_city) == 0) g_state.source_city.set(text);
                else if (std::strcmp(name, SCS_TELEMETRY_CONFIG_ATTRIBUTE_source_city_id) == 0) g_state.source_city_id.set(text);
                else if (std::strcmp(name, SCS_TELEMETRY_CONFIG_ATTRIBUTE_source_company) == 0) g_state.source_company.set(text);
                else if (std::strcmp(name, SCS_TELEMETRY_CONFIG_ATTRIBUTE_source_company_id) == 0) g_state.source_company_id.set(text);
                else if (std::strcmp(name, SCS_TELEMETRY_CONFIG_ATTRIBUTE_destination_city) == 0) g_state.dest_city.set(text);
                else if (std::strcmp(name, SCS_TELEMETRY_CONFIG_ATTRIBUTE_destination_city_id) == 0) g_state.dest_city_id.set(text);
                else if (std::strcmp(name, SCS_TELEMETRY_CONFIG_ATTRIBUTE_destination_company) == 0) g_state.dest_company.set(text);
                else if (std::strcmp(name, SCS_TELEMETRY_CONFIG_ATTRIBUTE_destination_company_id) == 0) g_state.dest_company_id.set(text);
            }
            else if (std::strcmp(name, SCS_TELEMETRY_CONFIG_ATTRIBUTE_income) == 0)
            {
                const scs_value_t& value = attribute->value;
                if (value.type == SCS_VALUE_TYPE_u64)
                {
                    g_state.has_income = true;
                    g_state.income = value.value_u64.value;
                }
                else if (value.type == SCS_VALUE_TYPE_s64 && value.value_s64.value >= 0)
                {
                    g_state.has_income = true;
                    g_state.income = static_cast<unsigned long long>(value.value_s64.value);
                }
                else
                {
                    double number = 0;
                    if (numeric_value(value, number) && number >= 0)
                    {
                        g_state.has_income = true;
                        g_state.income = static_cast<unsigned long long>(number);
                    }
                }
            }
        }
    }
}

SCSAPI_VOID on_gameplay(const scs_event_t, const void* const event_info, const scs_context_t)
{
    const auto* event = static_cast<const scs_telemetry_gameplay_event_t*>(event_info);
    if (!event || !event->id)
        return;

    if (std::strcmp(event->id, SCS_TELEMETRY_GAMEPLAY_EVENT_job_cancelled) == 0 ||
        std::strcmp(event->id, SCS_TELEMETRY_GAMEPLAY_EVENT_job_delivered) == 0)
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        clear_job_locked();
    }
}

// ---------------------------------------------------------------------------
// snapshot + sender

Snapshot make_snapshot_locked()
{
    Snapshot snapshot;
    snapshot.paused = g_state.paused;
    snapshot.jobActive = g_state.job_active;

    if (g_state.has_placement)
    {
        snapshot.hasPlacement = true;
        snapshot.x = g_state.x;
        snapshot.y = g_state.y;
        snapshot.z = g_state.z;
        snapshot.headingDeg = g_state.heading_deg;
    }
    if (g_state.has_speed) { snapshot.hasSpeed = true; snapshot.speedKph = g_state.speed_ms * 3.6; }
    if (g_state.has_limit) { snapshot.hasLimit = true; snapshot.limitKph = g_state.limit_ms * 3.6; }
    if (g_state.has_cruise) { snapshot.hasCruise = true; snapshot.cruiseKph = g_state.cruise_ms * 3.6; }
    if (g_state.has_distance) { snapshot.hasRouteDistance = true; snapshot.routeDistanceKm = g_state.distance_m / 1000.0; }
    if (g_state.has_time) { snapshot.hasRouteTime = true; snapshot.routeTimeSec = g_state.time_s; }
    if (g_state.has_fuel) { snapshot.hasFuel = true; snapshot.fuelLiters = g_state.fuel_l; }
    if (g_state.has_fuel_capacity) { snapshot.hasFuelCapacity = true; snapshot.fuelCapacityLiters = g_state.fuel_capacity_l; }
    if (g_state.has_local_scale) { snapshot.hasLocalScale = true; snapshot.localScale = g_state.local_scale; }

    if (g_state.has_truck_brand) { snapshot.hasTruckMake = true; snapshot.truckMake = g_state.truck_brand; }
    if (g_state.has_truck_name)
    {
        // The SDK's "truck" configuration only exposes brand + name (+ ids); "name" is the
        // display model name, so it feeds both truckModel and truckName.
        snapshot.hasTruckModel = true;
        snapshot.truckModel = g_state.truck_name;
        snapshot.hasTruckName = true;
        snapshot.truckName = g_state.truck_name;
    }

    if (g_state.cargo.has) { snapshot.hasCargo = true; snapshot.cargo = g_state.cargo.value; }
    if (g_state.source_city.has) { snapshot.hasSourceCity = true; snapshot.sourceCity = g_state.source_city.value; }
    if (g_state.source_city_id.has) { snapshot.hasSourceCityId = true; snapshot.sourceCityId = g_state.source_city_id.value; }
    if (g_state.source_company.has) { snapshot.hasSourceCompany = true; snapshot.sourceCompany = g_state.source_company.value; }
    if (g_state.source_company_id.has) { snapshot.hasSourceCompanyId = true; snapshot.sourceCompanyId = g_state.source_company_id.value; }
    if (g_state.dest_city.has) { snapshot.hasDestCity = true; snapshot.destCity = g_state.dest_city.value; }
    if (g_state.dest_city_id.has) { snapshot.hasDestCityId = true; snapshot.destCityId = g_state.dest_city_id.value; }
    if (g_state.dest_company.has) { snapshot.hasDestCompany = true; snapshot.destCompany = g_state.dest_company.value; }
    if (g_state.dest_company_id.has) { snapshot.hasDestCompanyId = true; snapshot.destCompanyId = g_state.dest_company_id.value; }
    if (g_state.has_income) { snapshot.hasIncome = true; snapshot.income = g_state.income; }

    return snapshot;
}

void sender_loop()
{
    using namespace std::chrono;
    const auto period = milliseconds(1000 / (g_hz > 0 ? g_hz : 10));
    auto next = steady_clock::now();

    while (!g_stop.load(std::memory_order_relaxed))
    {
        next += period;
        const auto now = steady_clock::now();
        if (next < now)
            next = now;
        std::this_thread::sleep_until(next);
        if (g_stop.load(std::memory_order_relaxed))
            break;

        Snapshot snapshot;
        {
            std::lock_guard<std::mutex> lock(g_mutex);
            // Never send real-looking zero coordinates. Packets start only after the game has
            // reported "started" (we are driving) and a placement value exists. When the game is
            // paused afterwards we keep sending the last known values with "paused":true.
            if (!g_state.driving_seen || !g_state.has_placement)
                continue;
            snapshot = make_snapshot_locked();
        }

        const std::string packet = telemetry_format::build_packet(snapshot);
        // Non-blocking UDP socket, no listener required. A missing listener must never stall the game.
        sendto(g_socket, packet.data(), static_cast<int>(packet.size()), 0,
               reinterpret_cast<const sockaddr*>(&g_address), sizeof(g_address));
    }
}

} // namespace

bool start(const scs_telemetry_init_params_v101_t* params, const Options& options)
{
    if (!params)
        return false;
    if (g_running.exchange(true))
        return true; // already started

    g_params = params;
    g_hz = (options.hz >= 1 && options.hz <= 60) ? options.hz : 10;

    // Reset before registering anything: the SDK may invoke a callback synchronously during registration.
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        clear_all_locked();
    }

    auto register_event = [params](scs_event_t event, scs_telemetry_event_callback_t callback, const char* name) {
        const scs_result_t result = params->register_for_event(event, callback, nullptr);
        if (result != SCS_RESULT_ok)
            scs_logging::scs_log(0, "[RouteDeck] telemetry event '%s' registration failed (%u)", name, static_cast<unsigned>(result));
    };
    register_event(SCS_TELEMETRY_EVENT_paused, &on_paused, "paused");
    register_event(SCS_TELEMETRY_EVENT_started, &on_started, "started");
    register_event(SCS_TELEMETRY_EVENT_configuration, &on_configuration, "configuration");
    register_event(SCS_TELEMETRY_EVENT_gameplay, &on_gameplay, "gameplay");

    auto register_channel = [params](const char* name, scs_value_type_t type, scs_telemetry_channel_callback_t callback) {
        const scs_result_t result = params->register_for_channel(name, SCS_U32_NIL, type,
                                                                 SCS_TELEMETRY_CHANNEL_FLAG_no_value, callback, nullptr);
        if (result != SCS_RESULT_ok)
            scs_logging::scs_log(0, "[RouteDeck] telemetry channel '%s' registration failed (%u)", name, static_cast<unsigned>(result));
    };
    register_channel(SCS_TELEMETRY_TRUCK_CHANNEL_world_placement, SCS_VALUE_TYPE_dplacement, &on_world_placement);
    register_channel(SCS_TELEMETRY_TRUCK_CHANNEL_speed, SCS_VALUE_TYPE_float, &on_speed);
    register_channel(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_distance, SCS_VALUE_TYPE_float, &on_navigation_distance);
    register_channel(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_time, SCS_VALUE_TYPE_float, &on_navigation_time);
    register_channel(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_speed_limit, SCS_VALUE_TYPE_float, &on_navigation_speed_limit);
    register_channel(SCS_TELEMETRY_TRUCK_CHANNEL_cruise_control, SCS_VALUE_TYPE_float, &on_cruise_control);
    register_channel(SCS_TELEMETRY_TRUCK_CHANNEL_fuel, SCS_VALUE_TYPE_float, &on_fuel_amount);
    register_channel(SCS_TELEMETRY_CHANNEL_local_scale, SCS_VALUE_TYPE_float, &on_local_scale);

    WSADATA wsa{};
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0)
    {
        scs_logging::scs_log(2, "[RouteDeck] telemetry: WSAStartup failed; UDP sender disabled");
        g_running.store(false);
        g_params = nullptr;
        return false;
    }

    g_socket = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (g_socket == INVALID_SOCKET)
    {
        scs_logging::scs_log(2, "[RouteDeck] telemetry: socket() failed (%d); UDP sender disabled", WSAGetLastError());
        WSACleanup();
        g_running.store(false);
        g_params = nullptr;
        return false;
    }

    // Non-blocking + small send buffer: sends can never block the sender thread for long.
    u_long nonBlocking = 1;
    ioctlsocket(g_socket, FIONBIO, &nonBlocking);
    int sendBuffer = 64 * 1024;
    setsockopt(g_socket, SOL_SOCKET, SO_SNDBUF, reinterpret_cast<const char*>(&sendBuffer), sizeof(sendBuffer));

    std::memset(&g_address, 0, sizeof(g_address));
    g_address.sin_family = AF_INET;
    g_address.sin_port = htons(options.port);
    if (InetPtonA(AF_INET, options.host.c_str(), &g_address.sin_addr) != 1)
    {
        scs_logging::scs_log(2, "[RouteDeck] telemetry: invalid host '%s', falling back to 127.0.0.1", options.host.c_str());
        InetPtonA(AF_INET, "127.0.0.1", &g_address.sin_addr);
    }

    g_stop.store(false);
    g_thread = std::thread(sender_loop);

    scs_logging::scs_log(0, "[RouteDeck] UDP telemetry sender started on %s:%u (%d Hz, 'ROUTEDECK_TELEMETRY {json}')",
                         options.host.c_str(), static_cast<unsigned>(options.port), g_hz);
    return true;
}

void stop()
{
    if (!g_running.exchange(false))
        return;

    g_stop.store(true);
    if (g_thread.joinable())
        g_thread.join();

    if (g_socket != INVALID_SOCKET)
    {
        closesocket(g_socket);
        g_socket = INVALID_SOCKET;
    }
    WSACleanup();
    g_params = nullptr;

    std::lock_guard<std::mutex> lock(g_mutex);
    clear_all_locked();
}

} // namespace rd::telemetry
