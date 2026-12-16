#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::buildings {

constexpr int32_t MAX_ROOFEQ_VERTS = 6144;
constexpr int32_t MAX_ROOFEQ_INDICES = 18432;
constexpr int32_t ROOFEQ_SUB_RANGES = 4; // 0=steel_housing, 1=solar_glass, 2=concrete_plinth, 3=safety_markings

enum RoofEquipmentPresetCode : int32_t {
    ROOFEQ_HVAC_CHILLERS     = 0,
    ROOFEQ_SOLAR_PV_ARRAY    = 1,
    ROOFEQ_WATER_TOWER       = 2,
    ROOFEQ_ELEVATOR_PENTHOUSE = 3,
    ROOFEQ_HELIPAD_DECK      = 4,
    ROOFEQ_SKYLIGHT_TELECOM  = 5,
    ROOFEQ_FULL_COMMERCIAL   = 6,
};

/**
 * Pure freestanding C++20 Procedural Rooftop Equipment & Mechanical Pack Kernel.
 * Generates HVAC chillers with fans/ducts, angled 15-deg tropical Solar PV rows,
 * elevated cylindrical water tanks, elevator penthouses, helipad decks, skylights,
 * telecom masts, and vibration plinths bounded cleanly inside `(roofW - 2m) x (roofD - 2m)`.
 */
class RoofEquipmentMeshKernel {
public:
    float positions[MAX_ROOFEQ_VERTS * 3];
    float normals[MAX_ROOFEQ_VERTS * 3];
    float uvs[MAX_ROOFEQ_VERTS * 2];
    float colors[MAX_ROOFEQ_VERTS * 3];
    uint32_t indices[MAX_ROOFEQ_INDICES];

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t outUnitCount = 0;
    int32_t rangeStart[ROOFEQ_SUB_RANGES]{0, 0, 0, 0};
    int32_t rangeCount[ROOFEQ_SUB_RANGES]{0, 0, 0, 0};

    constexpr RoofEquipmentMeshKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Generates batched rooftop equipment geometry sitting at `roofBaseY`
     * within safe setback margins `(roofW - 2m) x (roofD - 2m)`.
     * Returns total index count across ranges 0..3.
     */
    int32_t buildEquipmentPack(
        int32_t presetCode,
        float roofW,
        float roofD,
        float roofBaseY,
        uint32_t seed
    ) noexcept;

private:
    struct EqOp {
        uint8_t kind = 0; // 0=box, 1=cyl
        uint8_t range = 0;
        float w = 1.0f, h = 1.0f, d = 1.0f;
        float rTop = 0.5f, rBot = 0.5f;
        int32_t segs = 12;
        float cx = 0.0f, cy = 0.0f, cz = 0.0f;
        float rotX = 0.0f, rotY = 0.0f;
        uint32_t rgbHex = 0xCBD5E1u;
    };

    static constexpr int32_t MAX_EQ_OPS = 256;
    EqOp ops[MAX_EQ_OPS];
    int32_t opCount = 0;

    void queueBox(
        float w, float h, float d,
        float cx, float cy, float cz,
        float rotX, float rotY,
        uint8_t range, uint32_t rgbHex
    ) noexcept;

    void queueCyl(
        float rTop, float rBot, float h, int32_t segs,
        float cx, float cy, float cz,
        uint8_t range, uint32_t rgbHex
    ) noexcept;

    void appendBoxOp(const EqOp& op) noexcept;
    void appendCylOp(const EqOp& op) noexcept;

    void addChillerCluster(float ox, float baseY, float oz, float spanX, float spanZ) noexcept;
    void addSolarArray(float ox, float baseY, float oz, float spanX, float spanZ) noexcept;
    void addWaterTankTower(float ox, float baseY, float oz, float scale) noexcept;
    void addElevatorPenthouse(float ox, float baseY, float oz, float pw, float pd, float ph) noexcept;
    void addHelipadDeck(float ox, float baseY, float oz, float radius) noexcept;
    void addSkylightsAndTelecom(float ox, float baseY, float oz, float spanX, float spanZ) noexcept;
};

} // namespace arscity::buildings
