#include "telemetry_format.h"

#include <cmath>
#include <cstdio>
#include <cstring>

namespace rd::telemetry_format {
namespace {

// Length of a valid UTF-8 sequence starting at p[0], or 0 if it is not valid UTF-8.
size_t valid_utf8_sequence(const unsigned char* p, size_t available)
{
    const unsigned char c = p[0];
    if (c < 0x80)
        return 1;

    size_t length = 0;
    unsigned int cp = 0;
    if ((c & 0xE0) == 0xC0) { length = 2; cp = c & 0x1F; }
    else if ((c & 0xF0) == 0xE0) { length = 3; cp = c & 0x0F; }
    else if ((c & 0xF8) == 0xF0) { length = 4; cp = c & 0x07; }
    else return 0;

    if (length > available)
        return 0;
    for (size_t i = 1; i < length; ++i)
    {
        if ((p[i] & 0xC0) != 0x80)
            return 0;
        cp = (cp << 6) | (p[i] & 0x3F);
    }
    // Reject overlong encodings, UTF-16 surrogates and out-of-range code points.
    if ((length == 2 && cp < 0x80) || (length == 3 && cp < 0x800) || (length == 4 && cp < 0x10000))
        return 0;
    if (cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF))
        return 0;
    return length;
}

void append_escaped(std::string& out, const std::string& value)
{
    const unsigned char* data = reinterpret_cast<const unsigned char*>(value.data());
    const size_t size = value.size();
    size_t i = 0;
    while (i < size)
    {
        const unsigned char c = data[i];
        switch (c)
        {
        case '"': out += "\\\""; ++i; continue;
        case '\\': out += "\\\\"; ++i; continue;
        case '\b': out += "\\b"; ++i; continue;
        case '\f': out += "\\f"; ++i; continue;
        case '\n': out += "\\n"; ++i; continue;
        case '\r': out += "\\r"; ++i; continue;
        case '\t': out += "\\t"; ++i; continue;
        default: break;
        }
        if (c < 0x20)
        {
            char buffer[8];
            std::snprintf(buffer, sizeof(buffer), "\\u%04X", static_cast<unsigned int>(c));
            out += buffer;
            ++i;
            continue;
        }
        if (c < 0x80)
        {
            out.push_back(static_cast<char>(c));
            ++i;
            continue;
        }
        const size_t length = valid_utf8_sequence(data + i, size - i);
        if (length == 0)
        {
            // Keep the packet valid UTF-8/JSON even if the game hands us a broken string.
            out += "\\uFFFD";
            ++i;
            continue;
        }
        out.append(reinterpret_cast<const char*>(data + i), length);
        i += length;
    }
}

void separator(std::string& out)
{
    if (!out.empty() && out.back() != '{')
        out.push_back(',');
}

void append_number(std::string& out, const char* key, double value, int precision)
{
    if (!std::isfinite(value))
        return; // never emit NaN/Infinity: that is not valid JSON
    char buffer[64];
    std::snprintf(buffer, sizeof(buffer), "%.*f", precision, value);
    // Avoid "-0.000"
    if (std::strcmp(buffer, "-0.000") == 0)
        std::strcpy(buffer, "0.000");
    separator(out);
    out.push_back('"');
    out += key;
    out += "\":";
    out += buffer;
}

void append_string(std::string& out, const char* key, const std::string& value)
{
    separator(out);
    out.push_back('"');
    out += key;
    out += "\":\"";
    append_escaped(out, value);
    out.push_back('"');
}

void append_bool(std::string& out, const char* key, bool value)
{
    separator(out);
    out.push_back('"');
    out += key;
    out += "\":";
    out += value ? "true" : "false";
}

void append_ull(std::string& out, const char* key, unsigned long long value)
{
    char buffer[32];
    std::snprintf(buffer, sizeof(buffer), "%llu", value);
    separator(out);
    out.push_back('"');
    out += key;
    out += "\":";
    out += buffer;
}

} // namespace

std::string build_json(const Snapshot& s)
{
    std::string out;
    out.reserve(768);
    out.push_back('{');

    if (s.hasPlacement)
    {
        append_number(out, "x", s.x, 3);
        append_number(out, "y", s.y, 3);
        append_number(out, "z", s.z, 3);
        append_number(out, "headingDeg", s.headingDeg, 2);
    }
    if (s.hasSpeed) append_number(out, "speedKph", s.speedKph, 2);
    if (s.hasLimit) append_number(out, "limitKph", s.limitKph, 2);
    if (s.hasCruise) append_number(out, "cruiseKph", s.cruiseKph, 2);
    if (s.hasRouteDistance) append_number(out, "routeDistanceKm", s.routeDistanceKm, 3);
    if (s.hasRouteTime)
    {
        append_number(out, "routeTimeMin", s.routeTimeSec / 60.0, 2);
        append_number(out, "routeTimeSec", s.routeTimeSec, 1);
    }
    if (s.hasFuel) append_number(out, "fuelLiters", s.fuelLiters, 2);
    if (s.hasFuelCapacity) append_number(out, "fuelCapacityLiters", s.fuelCapacityLiters, 2);
    if (s.hasLocalScale) append_number(out, "localScale", s.localScale, 5);

    if (s.hasTruckMake) append_string(out, "truckMake", s.truckMake);
    if (s.hasTruckModel) append_string(out, "truckModel", s.truckModel);
    if (s.hasTruckName) append_string(out, "truckName", s.truckName);

    append_bool(out, "jobActive", s.jobActive);

    if (s.hasCargo) append_string(out, "cargo", s.cargo);
    if (s.hasSourceCity) append_string(out, "sourceCity", s.sourceCity);
    if (s.hasSourceCityId) append_string(out, "sourceCityId", s.sourceCityId);
    if (s.hasSourceCompany) append_string(out, "sourceCompany", s.sourceCompany);
    if (s.hasSourceCompanyId) append_string(out, "sourceCompanyId", s.sourceCompanyId);
    if (s.hasDestCity) append_string(out, "destCity", s.destCity);
    if (s.hasDestCityId) append_string(out, "destCityId", s.destCityId);
    if (s.hasDestCompany) append_string(out, "destCompany", s.destCompany);
    if (s.hasDestCompanyId) append_string(out, "destCompanyId", s.destCompanyId);
    if (s.hasIncome) append_ull(out, "income", s.income);

    append_bool(out, "paused", s.paused);

    out.push_back('}');
    return out;
}

std::string build_packet(const Snapshot& s)
{
    std::string packet;
    packet.reserve(800);
    packet += kPrefix;
    packet += build_json(s);
    packet.push_back('\n');
    return packet;
}

} // namespace rd::telemetry_format
