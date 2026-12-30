// End-to-end test of the RouteDeck UDP telemetry sender WITHOUT the game.
//
// It impersonates the SCS telemetry host: provides fake register_for_* functions, feeds channel and
// event callbacks exactly like the game would, and listens on UDP 127.0.0.1:48157 to inspect the
// real datagrams produced by rd::telemetry (the same code the plugin uses in-game).
//
// Output: "STEP ..." markers plus one "PKT <datagram>" line per distinct validated datagram.
// tools/parse_udp_test.py validates the datagrams as JSON and checks the contract.
#include <WinSock2.h>
#include <WS2tcpip.h>
#include <Windows.h>

#include "../src/telemetry/telemetry.h"

#include <scs_sdk/common/scssdk_telemetry_common_channels.h>
#include <scs_sdk/common/scssdk_telemetry_common_configs.h>
#include <scs_sdk/common/scssdk_telemetry_common_gameplay_events.h>
#include <scs_sdk/common/scssdk_telemetry_truck_common_channels.h>

#include <cstdio>
#include <cstring>
#include <map>
#include <string>

namespace {

constexpr uint16_t kTestPort = 48157;

scs_telemetry_event_callback_t g_events[8]{};
std::map<std::string, scs_telemetry_channel_callback_t> g_channels;

SCSAPI_VOID fake_log(const scs_log_type_t, const scs_string_t message)
{
    std::printf("LOG %s\n", message ? message : "");
}

SCSAPI_RESULT fake_register_for_event(const scs_event_t event, const scs_telemetry_event_callback_t callback, const scs_context_t)
{
    if (event < 8)
        g_events[event] = callback;
    return SCS_RESULT_ok;
}

SCSAPI_RESULT fake_unregister_from_event(const scs_event_t) { return SCS_RESULT_ok; }

SCSAPI_RESULT fake_register_for_channel(const scs_string_t name, const scs_u32_t, const scs_value_type_t, const scs_u32_t,
                                        const scs_telemetry_channel_callback_t callback, const scs_context_t)
{
    g_channels[name] = callback;
    return SCS_RESULT_ok;
}

SCSAPI_RESULT fake_unregister_from_channel(const scs_string_t, const scs_u32_t, const scs_value_type_t) { return SCS_RESULT_ok; }

void fire_event(scs_event_t event, const void* info = nullptr)
{
    const auto callback = g_events[event];
    if (callback)
        callback(event, info, nullptr);
}

void fire_channel(const char* name, const scs_value_t& value)
{
    const auto it = g_channels.find(name);
    if (it == g_channels.end())
    {
        std::printf("FAIL channel callback not registered: %s\n", name);
        return;
    }
    it->second(name, SCS_U32_NIL, &value, nullptr);
}

scs_value_t make_float(float v)
{
    scs_value_t value{};
    value.type = SCS_VALUE_TYPE_float;
    value.value_float.value = v;
    return value;
}

void add_string(scs_named_value_t* attributes, int& count, const char* name, const char* text)
{
    attributes[count].name = name;
    attributes[count].value.type = SCS_VALUE_TYPE_string;
    attributes[count].value.value_string.value = text;
    ++count;
}

SOCKET g_rx = INVALID_SOCKET;

bool receive(std::string& out, int timeout_ms)
{
    const ULONGLONG begin = GetTickCount64();
    while (GetTickCount64() - begin < static_cast<ULONGLONG>(timeout_ms))
    {
        char buffer[4096];
        int received = recvfrom(g_rx, buffer, sizeof(buffer), 0, nullptr, nullptr);
        if (received > 0)
        {
            out.assign(buffer, static_cast<size_t>(received));
            return true;
        }
        Sleep(5);
    }
    return false;
}

// Collect packets for `duration_ms`; returns count and keeps the last distinct packet.
int drain(int duration_ms, std::string& last)
{
    int count = 0;
    std::string packet;
    const ULONGLONG begin = GetTickCount64();
    while (GetTickCount64() - begin < static_cast<ULONGLONG>(duration_ms))
    {
        if (receive(packet, 20))
        {
            if (packet != last)
            {
                last = packet;
                ++count;
            }
        }
    }
    return count;
}

void report(const char* step, const std::string& last)
{
    std::printf("STEP %s\n", step);
    if (!last.empty())
        std::printf("PKT %s", last.c_str()); // packet already ends with '\n'
}

} // namespace

int main()
{
    WSADATA wsa{};
    WSAStartup(MAKEWORD(2, 2), &wsa);
    g_rx = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_port = htons(kTestPort);
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (bind(g_rx, reinterpret_cast<const sockaddr*>(&address), sizeof(address)) != 0)
    {
        std::printf("FAIL cannot bind test UDP port %u (%d)\n", kTestPort, WSAGetLastError());
        return 2;
    }
    u_long nonBlocking = 1;
    ioctlsocket(g_rx, FIONBIO, &nonBlocking);

    scs_telemetry_init_params_v101_t params{};
    params.common.log = &fake_log;
    params.register_for_event = &fake_register_for_event;
    params.unregister_from_event = &fake_unregister_from_event;
    params.register_for_channel = &fake_register_for_channel;
    params.unregister_from_channel = &fake_unregister_from_channel;

    rd::telemetry::Options options;
    options.host = "127.0.0.1";
    options.port = kTestPort;
    options.hz = 20;
    if (!rd::telemetry::start(&params, options))
    {
        std::printf("FAIL telemetry::start returned false\n");
        return 2;
    }

    // ---- step 1: placement arrives while the game is still paused (main menu)
    scs_value_t placement{};
    placement.type = SCS_VALUE_TYPE_dplacement;
    placement.value_dplacement.position.x = 1000.5;
    placement.value_dplacement.position.y = 20.25;
    placement.value_dplacement.position.z = 3000.75;
    placement.value_dplacement.orientation.heading = 0.25f; // 90 degrees
    fire_channel(SCS_TELEMETRY_TRUCK_CHANNEL_world_placement, placement);
    Sleep(150);

    std::string last;
    int count = drain(300, last);
    report(count == 0 ? "T1_no_packets_before_started PASS" : "T1_no_packets_before_started FAIL", last);
    last.clear();

    // ---- step 2: "started" event + channels + configuration
    fire_event(SCS_TELEMETRY_EVENT_started);
    fire_channel(SCS_TELEMETRY_TRUCK_CHANNEL_speed, make_float(25.0f));                 // 90 km/h
    fire_channel(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_speed_limit, make_float(22.2222f)); // 80 km/h
    fire_channel(SCS_TELEMETRY_TRUCK_CHANNEL_cruise_control, make_float(23.6111f));     // 85 km/h
    fire_channel(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_distance, make_float(123456.0f)); // 123.456 km
    fire_channel(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_time, make_float(3725.0f));     // 62.08 min
    fire_channel(SCS_TELEMETRY_TRUCK_CHANNEL_fuel, make_float(412.5f));
    fire_channel(SCS_TELEMETRY_CHANNEL_local_scale, make_float(19.0f));

    {
        scs_named_value_t truck[6]{};
        int n = 0;
        add_string(truck, n, "brand", "Volvo");
        add_string(truck, n, "name", "FH 2012");
        add_string(truck, n, "id", "volvo.fh16_2012");
        truck[n].name = "fuel.capacity";
        truck[n].value.type = SCS_VALUE_TYPE_float;
        truck[n].value.value_float.value = 700.0f;
        ++n;
        truck[n].name = "cabin_position"; // unknown to us, must be ignored
        truck[n].value.type = SCS_VALUE_TYPE_fvector;
        truck[n].value.value_fvector = {0.0f, 0.0f, 0.0f};
        ++n;
        // terminator: zero-initialised entry with name == nullptr
        scs_telemetry_configuration_t configuration{};
        configuration.id = SCS_TELEMETRY_CONFIG_truck;
        configuration.attributes = truck;
        fire_event(SCS_TELEMETRY_EVENT_configuration, &configuration);
    }
    {
        scs_named_value_t job[12]{};
        int n = 0;
        add_string(job, n, "cargo", "Cargo \"A\" \\ test");
        add_string(job, n, "cargo.id", "cargo.a");
        add_string(job, n, "source.city", "Санкт-Петербург");
        add_string(job, n, "source.city.id", "saint_petersburg");
        add_string(job, n, "source.company", "LKW Логистика");
        add_string(job, n, "source.company.id", "lkwlog");
        add_string(job, n, "destination.city", "Berlin");
        add_string(job, n, "destination.city.id", "berlin");
        add_string(job, n, "destination.company", "Tradeaux");
        add_string(job, n, "destination.company.id", "tradeaux");
        job[n].name = "income";
        job[n].value.type = SCS_VALUE_TYPE_u64;
        job[n].value.value_u64.value = 123456;
        ++n;
        // terminator entry left zero-initialised
        scs_telemetry_configuration_t configuration{};
        configuration.id = SCS_TELEMETRY_CONFIG_job;
        configuration.attributes = job;
        fire_event(SCS_TELEMETRY_EVENT_configuration, &configuration);
    }

    count = drain(600, last);
    report(count > 0 ? "T2_driving_packets PASS" : "T2_driving_packets FAIL", last);
    last.clear();

    // ---- step 3: game paused -> same data, "paused":true
    fire_event(SCS_TELEMETRY_EVENT_paused);
    Sleep(80);
    count = drain(250, last);
    last.clear(); // drop the first (possibly still old-state) datagram
    count = drain(250, last);
    report(count > 0 ? "T3_paused_packets PASS" : "T3_paused_packets FAIL", last);
    last.clear();

    // ---- step 4: job delivered -> jobActive:false, job keys gone
    {
        scs_telemetry_gameplay_event_t delivered{};
        delivered.id = SCS_TELEMETRY_GAMEPLAY_EVENT_job_delivered;
        scs_named_value_t terminator{};
        delivered.attributes = &terminator;
        fire_event(SCS_TELEMETRY_EVENT_gameplay, &delivered);
    }
    Sleep(80);
    drain(150, last);
    last.clear();
    count = drain(250, last);
    report(count > 0 ? "T4_job_cleared PASS" : "T4_job_cleared FAIL", last);
    last.clear();

    // ---- step 5: an empty job configuration also means "no job"
    {
        scs_named_value_t terminator{};
        scs_telemetry_configuration_t configuration{};
        configuration.id = SCS_TELEMETRY_CONFIG_job;
        configuration.attributes = &terminator;
        fire_event(SCS_TELEMETRY_EVENT_configuration, &configuration);
    }
    Sleep(80);
    drain(150, last);
    last.clear();
    count = drain(250, last);
    report(count > 0 ? "T5_empty_job_config PASS" : "T5_empty_job_config FAIL", last);

    // ---- step 6: telemetry is unavailable (value == nullptr with the no_value flag)
    {
        const auto it = g_channels.find(SCS_TELEMETRY_TRUCK_CHANNEL_speed);
        if (it != g_channels.end())
            it->second(SCS_TELEMETRY_TRUCK_CHANNEL_speed, SCS_U32_NIL, nullptr, nullptr);
    }
    Sleep(80);
    drain(150, last);
    last.clear();
    count = drain(250, last);
    report(count > 0 ? "T6_unavailable_channel_omitted PASS" : "T6_unavailable_channel_omitted FAIL", last);
    last.clear();

    // ---- step 7: listener gone -> sender keeps running, nothing blocks
    closesocket(g_rx);
    g_rx = INVALID_SOCKET;
    fire_channel(SCS_TELEMETRY_TRUCK_CHANNEL_speed, make_float(30.0f));
    Sleep(300);
    std::printf("STEP T7_no_listener_survived PASS\n");

    rd::telemetry::stop();
    std::printf("STEP T8_stopped PASS\n");
    WSACleanup();
    return 0;
}
