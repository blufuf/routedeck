// RouteDeckBridge - telemetry packet formatting (no game/SDK dependencies).
//
// Wire format (one UDP datagram, UTF-8):
//     ROUTEDECK_TELEMETRY {"x":...,"y":...,"z":...,"headingDeg":...,...}\n
//
// A key is only present when the corresponding SDK channel/attribute currently has a value.
// `jobActive` and `paused` are always present.
#pragma once

#include <cstdint>
#include <string>

namespace rd::telemetry_format {

struct Snapshot {
    bool paused{true};
    bool jobActive{false};

    bool hasPlacement{};
    double x{}, y{}, z{};
    double headingDeg{};

    bool hasSpeed{};
    double speedKph{};
    bool hasLimit{};
    double limitKph{};
    bool hasCruise{};
    double cruiseKph{};
    bool hasRouteDistance{};
    double routeDistanceKm{};
    bool hasRouteTime{};
    double routeTimeSec{};
    bool hasFuel{};
    double fuelLiters{};
    bool hasFuelCapacity{};
    double fuelCapacityLiters{};
    bool hasLocalScale{};
    double localScale{};

    bool hasTruckMake{};
    std::string truckMake;
    bool hasTruckModel{};
    std::string truckModel;
    bool hasTruckName{};
    std::string truckName;

    bool hasCargo{};
    std::string cargo;
    bool hasSourceCity{};
    std::string sourceCity;
    bool hasSourceCityId{};
    std::string sourceCityId;
    bool hasSourceCompany{};
    std::string sourceCompany;
    bool hasSourceCompanyId{};
    std::string sourceCompanyId;
    bool hasDestCity{};
    std::string destCity;
    bool hasDestCityId{};
    std::string destCityId;
    bool hasDestCompany{};
    std::string destCompany;
    bool hasDestCompanyId{};
    std::string destCompanyId;

    bool hasIncome{};
    unsigned long long income{};
};

inline constexpr const char* kPrefix = "ROUTEDECK_TELEMETRY ";

// JSON object only, e.g. {"x":1.000,...,"jobActive":false,"paused":true}
std::string build_json(const Snapshot& snapshot);

// Complete datagram: prefix + JSON + '\n'
std::string build_packet(const Snapshot& snapshot);

} // namespace rd::telemetry_format
