cmake_minimum_required(VERSION 3.20)
project(arscity_core VERSION 5.4.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(ARSCITY_CORE_SOURCES
    core/terrain/TerrainKernel.cpp
    core/simulation/TrafficKernel.cpp
    core/simulation/PedestrianKernel.cpp
    core/textures/PbrTextureKernel.cpp
    core/analysis/UrbanAnalysisKernel.cpp
    core/zoning/ZoningGeometryKernel.cpp
    core/roads/RoadGeometryKernel.cpp
    core/roads/RoadSpatialKernel.cpp
    core/geometry/MeshBufferKernel.cpp
    core/physics/PhysicsLodKernel.cpp
    core/aesthetics/SubdivisionAestheticKernel.cpp
    core/world/BiomeFloraKernel.cpp
    core/simulation/FloodSimulationKernel.cpp
    core/buildings/BuildingGeometryKernel.cpp
    core/buildings/FacadeTectonicKernel.cpp
    core/roads/IntersectionGeometryKernel.cpp
    core/transit/TransitGraphKernel.cpp
    core/world/FloraGeometryKernel.cpp
    core/simulation/AgentMeshKernel.cpp
    core/buildings/InteriorGeometryKernel.cpp
    core/buildings/FurnitureMeshKernel.cpp
    core/buildings/TectonicComponentKernel.cpp
    core/world/HydrologyMeshKernel.cpp
    core/roads/StreetscapePropKernel.cpp
    core/spatial/SpatialCullingBatchKernel.cpp
    core/analysis/MicroclimateAcousticKernel.cpp
    core/simulation/HydroRunoffStructuralKernel.cpp
    core/buildings/PrefabArchetypeKernel.cpp
    core/buildings/CustomCadGeometryKernel.cpp
    core/world/PlacemakingPropKernel.cpp
    core/zoning/DistrictSubdivisionKernel.cpp
    core/roads/BridgeViaductMeshKernel.cpp
    core/world/AtmosphereWeatherKernel.cpp
    core/buildings/RoofEquipmentMeshKernel.cpp
    core/buildings/InteriorLayoutSolverKernel.cpp
    core/buildings/RoofSuperstructureKernel.cpp
    core/audio/ProceduralAudioDspKernel.cpp
    core/textures/ArchitecturalPbrAtlasKernel.cpp
    core/animation/SpringKinematicsKernel.cpp
    core/io/CityBinaryCodecKernel.cpp
    core/zoning/LotEvaluationBatchKernel.cpp
    core/spatial/RoadCurvatureSplineKernel.cpp
    core/buildings/CatalogParametricKernel.cpp
    core/spatial/SnapGizmoRayKernel.cpp
    core/analysis/SolarVentilationScoreKernel.cpp
    core/world/ProceduralMapGeneratorKernel.cpp
    core/world/SkyDomeLightingKernel.cpp
    core/analysis/CityEconomyAndInfraKernel.cpp
    core/world/LandscapeBiomeLayoutKernel.cpp
    core/buildings/CurtainWallGlazingKernel.cpp
    core/world/WindAndFoliageSwayKernel.cpp
    core/roads/IntersectionSignalPhaseKernel.cpp
    core/simulation/CrowdFlowFieldKernel.cpp
    core/analysis/PhotoOpticsCameraKernel.cpp
    core/buildings/BuildingThermalEnvelopeKernel.cpp
    core/world/CoastalWaveHydroKernel.cpp
)

add_library(arscity_core STATIC ${ARSCITY_CORE_SOURCES})
target_include_directories(arscity_core PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})

if(MSVC)
    target_compile_options(arscity_core PRIVATE /O2 /W4 /fp:fast)
else()
    target_compile_options(arscity_core PRIVATE -O3 -Wall -Wextra -fno-exceptions -fno-rtti)
endif()

if(EMSCRIPTEN)
    add_executable(arscity_core_wasm wasm/exports.cpp)
    target_link_libraries(arscity_core_wasm PRIVATE arscity_core)
    target_compile_options(arscity_core_wasm PRIVATE -O3 -msimd128 -fno-exceptions -fno-rtti)
    set_target_properties(arscity_core_wasm PROPERTIES
        SUFFIX ".wasm"
        RUNTIME_OUTPUT_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/../public/wasm"
    )
    target_link_options(arscity_core_wasm PRIVATE
        -O3
        -msimd128
        -sSTANDALONE_WASM=1
        -sINITIAL_MEMORY=67108864
        -sALLOW_MEMORY_GROWTH=1
        --no-entry
    )
else()
    enable_testing()
    add_executable(arscity_cpp_tests tests/cpp_core_tests.cpp)
    target_link_libraries(arscity_cpp_tests PRIVATE arscity_core)
    add_test(NAME arscity_cpp_core_tests COMMAND arscity_cpp_tests)
endif()
