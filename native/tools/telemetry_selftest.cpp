// Unit test for the telemetry packet formatter (no game/SDK required).
// Prints two packets (one full, one minimal) to stdout for validation by scripts/parse_selftest.py.
#include "../src/telemetry/telemetry_format.h"

#include <cstdio>

using namespace rd::telemetry_format;

int main()
{
    Snapshot full;
    full.paused = false;
    full.jobActive = true;

    full.hasPlacement = true;
    full.x = 1234.56789;
    full.y = 12.5;
    full.z = -9876.54321;
    full.headingDeg = 123.456;

    full.hasSpeed = true;
    full.speedKph = 83.42;
    full.hasLimit = true;
    full.limitKph = 90.0;
    full.hasCruise = true;
    full.cruiseKph = 85.0;
    full.hasRouteDistance = true;
    full.routeDistanceKm = 123.4567;
    full.hasRouteTime = true;
    full.routeTimeSec = 3725.5;
    full.hasFuel = true;
    full.fuelLiters = 412.34;
    full.hasFuelCapacity = true;
    full.fuelCapacityLiters = 700.0;
    full.hasLocalScale = true;
    full.localScale = 19.0;

    full.hasTruckMake = true;
    full.truckMake = "Volvo";
    full.hasTruckModel = true;
    full.truckModel = "FH 2012";
    full.hasTruckName = true;
    full.truckName = "FH 2012";

    // Quotes, backslashes, control characters and non-ASCII text must survive JSON encoding.
    full.hasCargo = true;
    full.cargo = "Cargo \"quoted\" \\ slash\nnewline\ttab";
    full.hasSourceCity = true;
    full.sourceCity = "\xD0\xA1\xD0\xB0\xD0\xBD\xD0\xBA\xD1\x82-\xD0\x9F\xD0\xB5\xD1\x82\xD0\xB5\xD1\x80\xD0\xB1\xD1\x83\xD1\x80\xD0\xB3"; // Санкт-Петербург (UTF-8)
    full.hasSourceCityId = true;
    full.sourceCityId = "saint_petersburg";
    full.hasSourceCompany = true;
    full.sourceCompany = "LKW \xD0\x9B\xD0\xBE\xD0\xB3\xD0\xB8\xD1\x81\xD1\x82\xD0\xB8\xD0\xBA\xD0\xB0"; // LKW Логистика
    full.hasSourceCompanyId = true;
    full.sourceCompanyId = "lkwlog";
    full.hasDestCity = true;
    full.destCity = "Berlin";
    full.hasDestCityId = true;
    full.destCityId = "berlin";
    full.hasDestCompany = true;
    full.destCompany = "Tradeaux";
    full.hasDestCompanyId = true;
    full.destCompanyId = "tradeaux";
    full.hasIncome = true;
    full.income = 123456789ULL;

    std::printf("%s", build_packet(full).c_str());

    // Minimal: placement only. Optional keys must be absent, booleans always present.
    Snapshot minimal;
    minimal.paused = true;
    minimal.hasPlacement = true;
    minimal.x = -0.0001;
    minimal.y = 0.0;
    minimal.z = 100.0;
    minimal.headingDeg = 359.99;
    std::printf("%s", build_packet(minimal).c_str());

    // Broken UTF-8 and control characters must still produce valid JSON.
    Snapshot broken;
    broken.paused = false;
    broken.hasCargo = true;
    broken.cargo = std::string("bad \xC3\x28 utf8 \x01\x1F end", 17);
    std::printf("%s", build_packet(broken).c_str());
    return 0;
}
