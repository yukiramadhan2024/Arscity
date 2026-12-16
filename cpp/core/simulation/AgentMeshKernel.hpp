#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::simulation {

constexpr int32_t MAX_AGENT_VERTS = 8192;
constexpr int32_t MAX_AGENT_INDICES = 32768;

enum VehicleArchetypeId : int32_t {
    VEHICLE_HATCHBACK = 0,
    VEHICLE_MPV       = 1,
    VEHICLE_SEDAN     = 2,
    VEHICLE_SHUTTLE   = 3,
};

enum VehiclePartId : int32_t {
    VEHICLE_PART_BODY       = 0,
    VEHICLE_PART_GLASS      = 1,
    VEHICLE_PART_TRIM_WHEEL = 2,
    VEHICLE_PART_RIM        = 3,
    VEHICLE_PART_LIGHTS     = 4,
    VEHICLE_PART_SHADOW     = 5,
};

enum PedestrianPartId : int32_t {
    PED_PART_TORSO_HEAD = 0,
    PED_PART_UPPER_ARM  = 1,
    PED_PART_FOREARM    = 2,
    PED_PART_BENT_ARM   = 3,
    PED_PART_THIGH      = 4,
    PED_PART_CALF_SHOE  = 5,
    PED_PART_UMBRELLA   = 6,
};

/**
 * Pure freestanding C++20 Procedural Vehicle & Articulated NPC Geometry Kernel.
 * Generates 4 beveled automotive archetypes (with 18% tumblehome greenhouses, wheel wells,
 * metallic alloy rims, lights, and contact drop shadows) and 7 articulated organic
 * pedestrian parts with `color` and `aTintMask` attributes for zero-copy Three.js instancing.
 */
class AgentMeshKernel {
public:
    float positions[MAX_AGENT_VERTS * 3];
    float normals[MAX_AGENT_VERTS * 3];
    float uvs[MAX_AGENT_VERTS * 2];
    float colors[MAX_AGENT_VERTS * 3];
    float tintMask[MAX_AGENT_VERTS];
    uint32_t indices[MAX_AGENT_INDICES];

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;

    constexpr AgentMeshKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Generates a single sub-mesh part for a vehicle archetype (archetypeId 0..3, partId 0..5).
     * Returns index count written into `indices`.
     */
    int32_t buildVehiclePart(int32_t archetypeId, int32_t partId) noexcept;

    /**
     * Generates an articulated pedestrian body part or rain umbrella (partId 0..6).
     * Returns index count written into `indices`.
     */
    int32_t buildPedestrianPart(int32_t partId) noexcept;

private:
    struct Mat4f {
        float m[16];
    };

    static Mat4f matIdentity() noexcept;
    static Mat4f matMul(const Mat4f& a, const Mat4f& b) noexcept;
    static Mat4f matTranslate(float x, float y, float z) noexcept;
    static Mat4f matRotateX(float angle) noexcept;
    static Mat4f matRotateY(float angle) noexcept;
    static Mat4f matRotateZ(float angle) noexcept;
    static Mat4f matScale(float sx, float sy, float sz) noexcept;

    int32_t pushVertex(
        float px, float py, float pz,
        float nx, float ny, float nz,
        float u, float v,
        uint32_t hexColor,
        float mask
    ) noexcept;

    void pushTri(uint32_t i0, uint32_t i1, uint32_t i2) noexcept;

    void recomputeNormalsRange(int32_t vertStart, int32_t idxStart) noexcept;

    void appendBox(
        float w, float h, float d,
        const Mat4f& xform,
        uint32_t hexColor, float mask = 0.0f
    ) noexcept;

    void appendCylinder(
        float radiusTop, float radiusBottom, float height, int32_t radialSegs,
        const Mat4f& xform,
        uint32_t hexColor, float mask = 0.0f,
        int32_t openEnded = 0,
        float thetaStart = 0.0f,
        float thetaLength = arscity::math::TWO_PI
    ) noexcept;

    void appendSphere(
        float radius, int32_t widthSegs, int32_t heightSegs,
        const Mat4f& xform,
        uint32_t hexColor, float mask = 0.0f,
        float phiStart = 0.0f,
        float phiLength = arscity::math::TWO_PI,
        float thetaStart = 0.0f,
        float thetaLength = arscity::math::PI
    ) noexcept;

    void appendCapsule(
        float radius, float length, int32_t capSegs, int32_t radialSegs,
        const Mat4f& xform,
        uint32_t hexColor, float mask = 0.0f
    ) noexcept;

    void appendTorusArc(
        float majorR, float minorR, int32_t radialSegs, int32_t tubularSegs,
        float arcAngle,
        const Mat4f& xform,
        uint32_t hexColor
    ) noexcept;

    void appendSculptedExtrude(
        const float* zyPoints, int32_t pointCount,
        float totalWidth,
        float bevelThickness, float bevelSize,
        float taperTopWidthRatio, float taperBottomWidthRatio,
        float noseTaperRatio, float roofCrown,
        uint32_t hexColor
    ) noexcept;

    void appendTaperedPillarPair(
        float xBottom, float xTop,
        float yBottom, float yTop,
        float zBottom, float zTop,
        float thicknessZ, float thicknessX,
        uint32_t hexColor
    ) noexcept;

    void appendWheel(
        float x, float y, float z,
        float tireRadius, float tireWidth,
        int32_t isRightSide, int32_t emitRimPart
    ) noexcept;
};

} // namespace arscity::simulation
