#if os(WASI)
import WASILibc
#else
import Foundation
import CoreGraphics
#endif

/// Each strip is a single row of evenly sized cels. A reach can borrow
/// pixels from behind the tail, so its anchor moves with the facing.
struct PetSpriteManifest {
    struct BreedEntry {
        let file: String
        let frames: [String]
        let baselineOverhang: [String: Int]
        let offsetX: [String: Int]?
        let contactSpans: [String: [Int]]
    }
    let cellWidth: Int
    let cellHeight: Int
    let breeds: [String: BreedEntry]
}

#if !os(WASI)
extension PetSpriteManifest: Decodable {}
extension PetSpriteManifest.BreedEntry: Decodable {}
extension PetBreed: Codable {}
#endif

// MARK: - Breed Character Profiles

struct PetPersonality: Equatable {
    let walkSpeed: CGFloat
    let sprintSpeed: CGFloat
    let climbSpeed: CGFloat
    let maxStepUp: CGFloat
    let maxStepDown: CGFloat
    let maxJumpGap: CGFloat
    let personalSpace: CGFloat
    let elevationPref: CGFloat
    let warmthPref: CGFloat
    let explorePref: CGFloat
    let socialPref: CGFloat
    let playPref: CGFloat
    let restPref: CGFloat
    let vantagePref: CGFloat
    let reactivity: CGFloat
}

enum PetBreed: String, CaseIterable, Equatable {
    case siberian
    case sheltie
    case americanShorthair = "american-shorthair"
    case corgi
    case tabby
    case shiba

    enum Kind: String, Equatable {
        case cat
        case dog
    }

    var kind: Kind {
        switch self {
        case .siberian, .americanShorthair, .tabby: return .cat
        case .sheltie, .corgi, .shiba: return .dog
        }
    }

    var canClimb: Bool { kind == .cat }

    var preferredPal: PetBreed? {
        switch self {
        case .siberian: return .sheltie
        case .sheltie: return .siberian
        default: return nil
        }
    }

    /// Static character profile giving each breed unmistakable physical & behavioral traits.
    var personality: PetPersonality {
        switch self {
        case .siberian:
            // Regal Cloud Percher: dignified stride, loves high warm panes, long loafs/grooms, calm
            return PetPersonality(
                walkSpeed: 40, sprintSpeed: 132, climbSpeed: 54,
                maxStepUp: 92, maxStepDown: 235, maxJumpGap: 170,
                personalSpace: 56, elevationPref: 0.90, warmthPref: 0.92,
                explorePref: 0.45, socialPref: 0.55, playPref: 0.40,
                restPref: 0.88, vantagePref: 0.72, reactivity: 0.30
            )
        case .americanShorthair:
            // Agile Acrobat Explorer: fastest climber & boldest jumper, high curiosity & vantage seeking
            return PetPersonality(
                walkSpeed: 48, sprintSpeed: 150, climbSpeed: 64,
                maxStepUp: 108, maxStepDown: 255, maxJumpGap: 196,
                personalSpace: 52, elevationPref: 0.85, warmthPref: 0.50,
                explorePref: 0.94, socialPref: 0.52, playPref: 0.78,
                restPref: 0.45, vantagePref: 0.85, reactivity: 0.62
            )
        case .tabby:
            // Playful Rascal: energetic sprinter, playful crouch-pounces, friendly & curious
            return PetPersonality(
                walkSpeed: 46, sprintSpeed: 152, climbSpeed: 56,
                maxStepUp: 94, maxStepDown: 240, maxJumpGap: 178,
                personalSpace: 48, elevationPref: 0.58, warmthPref: 0.65,
                explorePref: 0.74, socialPref: 0.82, playPref: 0.95,
                restPref: 0.54, vantagePref: 0.48, reactivity: 0.68
            )
        case .sheltie:
            // Attentive Herder: quick runner, high sociability & chime alertness, happy tail-wags
            return PetPersonality(
                walkSpeed: 50, sprintSpeed: 148, climbSpeed: 0,
                maxStepUp: 58, maxStepDown: 165, maxJumpGap: 130,
                personalSpace: 48, elevationPref: 0.35, warmthPref: 0.55,
                explorePref: 0.76, socialPref: 0.92, playPref: 0.82,
                restPref: 0.46, vantagePref: 0.45, reactivity: 0.74
            )
        case .corgi:
            // Cheerful Sploot Scout: short-legged cozy trot, eager sniffs, sploot rests, super friendly
            return PetPersonality(
                walkSpeed: 40, sprintSpeed: 126, climbSpeed: 0,
                maxStepUp: 28, maxStepDown: 105, maxJumpGap: 68,
                personalSpace: 46, elevationPref: 0.20, warmthPref: 0.68,
                explorePref: 0.66, socialPref: 0.90, playPref: 0.76,
                restPref: 0.66, vantagePref: 0.30, reactivity: 0.55
            )
        case .shiba:
            // Aloof Edge Sentinel: brisk stride, wide personal space, independent corner watcher
            return PetPersonality(
                walkSpeed: 52, sprintSpeed: 156, climbSpeed: 0,
                maxStepUp: 70, maxStepDown: 185, maxJumpGap: 148,
                personalSpace: 66, elevationPref: 0.50, warmthPref: 0.42,
                explorePref: 0.70, socialPref: 0.30, playPref: 0.48,
                restPref: 0.56, vantagePref: 0.92, reactivity: 0.42
            )
        }
    }

    var walkSpeed: CGFloat { personality.walkSpeed }
    var sprintSpeed: CGFloat { personality.sprintSpeed }
    var climbSpeed: CGFloat { personality.climbSpeed }
    var maxStepUp: CGFloat { personality.maxStepUp }
    var maxStepDown: CGFloat { personality.maxStepDown }
    var maxJumpGap: CGFloat { personality.maxJumpGap }
    var napChance: CGFloat { personality.restPref * 0.42 }

    // Distance from the foot anchor to the nose in the sniff cel.
    var noseReach: CGFloat {
        switch self {
        case .corgi, .shiba: return 20
        case .siberian: return 21
        case .tabby: return 22
        case .americanShorthair: return 23
        case .sheltie: return 24
        }
    }
}

// MARK: - Spatial Manifold Types

enum PetPaneStatus: Equatable {
    case shell
    case ready
    case working
    case result
}

struct PetPaneInput: Equatable {
    let id: String
    let rect: CGRect
    let active: Bool
    let status: PetPaneStatus
}

struct PetDividerInput: Equatable {
    let id: String
    let isVertical: Bool
    let rect: CGRect
}

struct PetLedge: Equatable {
    let id: String
    let surface: CGRect
    let x0: CGFloat
    let x1: CGFloat
    let rawX0: CGFloat
    let rawX1: CGFloat
    let y: CGFloat
    let active: Bool
    let status: PetPaneStatus
}

struct PetShaft: Equatable {
    let id: String
    let x: CGFloat
    let y0: CGFloat
    let y1: CGFloat
}

enum PetLinkKind: Equatable {
    case seam
    case climb
    case drop
    case leap
}

struct PetLink: Equatable {
    let kind: PetLinkKind
    let from: String
    let to: String
    let dividerId: String?
    var fromX: CGFloat
    let fromY: CGFloat
    let toX: CGFloat
    let toY: CGFloat
    var seamX: CGFloat
    let dy: CGFloat
    let dist: CGFloat
}

// MARK: - Visual & Behavior Types

enum PetEmoteKind: Equatable {
    case bang
    case notice
    case question
    case heart
    case note
}

struct PetEmote: Equatable {
    let kind: PetEmoteKind
    var t: CGFloat
    let dur: CGFloat
}

struct PetVfx: Equatable {
    enum Kind: Equatable {
        case dust
        case zzz
        case crumb
        case sparkleCat
        case sparkleDog
    }
    let kind: Kind
    var x: CGFloat
    var y: CGFloat
    var vx: CGFloat
    var vy: CGFloat
    var t: CGFloat
    let dur: CGFloat
    let size: CGFloat
}

enum PetState: String, Equatable {
    case idle
    case walk
    case vault
    case sleep
    case loaf
    case lieDown
    case groom
    case stretch
    case sit
    case sitWag
    case sniff
    case eat
    case crouch
    case headTilt
    case pant
    case playbow
    case bark
    case startle
    case greet
    case climb
    case leap
    case aside
    case hide
}

enum PetGait: Equatable {
    case stroll
    case trot
    case bound
}

/// Continuous homeostatic internal drives in [0, 1].
struct PetDrives: Equatable {
    var energy: CGFloat = 0.72
    var curiosity: CGFloat = 0.42
    var sociability: CGFloat = 0.40
    var playfulness: CGFloat = 0.36
    var alertness: CGFloat = 0.14
}

/// Per-ledge online predictive-coding expectation for curiosity & habituation.
struct PetLedgeBelief: Equatable {
    var warmth: CGFloat
    var chime: CGFloat
    var occupancy: CGFloat
    var familiarity: CGFloat
    var predictionError: CGFloat
}

enum PetEncounterRole: Equatable {
    case socialA
    case socialB
    case pawLead
    case pawReply
}

struct PetEncounter: Equatable {
    let partnerId: Int
    let role: PetEncounterRole
    var timer: CGFloat
    var guided = false

    var playingPaws: Bool { role == .pawLead || role == .pawReply }
}

// Both pets use the same clock. A second cat bats back, while a dog offers
// a paw and holds it for the cat.
enum PetPawPlay {
    static let beats: [(ms: Int, lead: String, reply: String, offer: String)] = [
        (310, "sit",       "sit",       "sit"),
        (155, "paw_lift",  "sit",       "sit"),
        (120, "paw_lift",  "paw_lift",  "paw_lift"),
        ( 75, "paw_reach", "paw_lift",  "paw_reach"),
        ( 95, "paw_reach", "paw_reach", "paw_reach"),
        ( 90, "paw_flick", "paw_reach", "paw_reach"),
        (110, "paw_lift",  "paw_flick", "paw_lift"),
        (180, "sit",       "paw_lift",  "paw_lift"),
        (110, "paw_lift",  "paw_reach", "paw_reach"),
        ( 90, "paw_reach", "paw_reach", "paw_reach"),
        ( 90, "paw_flick", "paw_flick", "paw_reach"),
        (100, "paw_lift",  "sit",       "paw_flick"),
        (135, "sit",       "sit",       "paw_lift"),
        (245, "sit",       "sit",       "sit")
    ]
    static let duration = CGFloat(beats.reduce(0) { $0 + $1.ms }) / 1000

    // The Corgi's paw is eight pixels shorter and five lower. Give it a
    // little spring at each tap, keeping its landing and clearance intact.
    static func corgiSpring(_ encounter: PetEncounter) -> CGFloat {
        var time = (duration - encounter.timer) * 1000
        var lift: CGFloat = 0
        for beat in beats {
            if beat.lead == "paw_reach", beat.offer == "paw_reach" {
                let t = (time - CGFloat(beat.ms) / 2) / 220
                lift = max(lift, 1 - t * t)
            }
            time -= CGFloat(beat.ms)
        }
        return lift
    }

    static func frame(_ encounter: PetEncounter, kind: PetBreed.Kind) -> String {
        var elapsed = (duration - encounter.timer) * 1000
        for beat in beats {
            elapsed -= CGFloat(beat.ms)
            if elapsed < 0 {
                if encounter.role == .pawLead { return beat.lead }
                return kind == .dog ? beat.offer : beat.reply
            }
        }
        return "sit"
    }
}

struct PetRoutineStep: Equatable {
    let state: PetState
    let dur: CGFloat
    let intent: String?
    let targetX: CGFloat?
    let gait: PetGait?
    let emote: PetEmoteKind?
    let emoteDur: CGFloat
    let hopVz: CGFloat?

    init(
        state: PetState,
        dur: CGFloat = 1.2,
        intent: String? = nil,
        targetX: CGFloat? = nil,
        gait: PetGait? = nil,
        emote: PetEmoteKind? = nil,
        emoteDur: CGFloat = 0.9,
        hopVz: CGFloat? = nil
    ) {
        self.state = state
        self.dur = dur
        self.intent = intent
        self.targetX = targetX
        self.gait = gait
        self.emote = emote
        self.emoteDur = emoteDur
        self.hopVz = hopVz
    }
}

struct PetVaultMotion: Equatable {
    let fromX: CGFloat
    let toX: CGFloat
    var t: CGFloat
    let dur: CGFloat
    let arcH: CGFloat
}

struct PetClimbMotion: Equatable {
    enum Phase: Equatable {
        case prep
        case mount
        case shaft
        case dismount
    }
    var phase: Phase
    var t: CGFloat
    let goingUp: Bool
    let prepDur: CGFloat
    let mountDur: CGFloat
    let shaftDur: CGFloat
    let dismountDur: CGFloat
    let fromX: CGFloat
    var fromY: CGFloat
    var seamX: CGFloat
    var toX: CGFloat
    var toY: CGFloat
    let shaftStartY: CGFloat
    var shaftEndY: CGFloat
    var stepPhase: Int
}

struct PetLeapMotion: Equatable {
    enum Phase: Equatable {
        case coil
        case air
        case land
    }
    let kind: PetLinkKind
    var phase: Phase
    var t: CGFloat
    let coilDur: CGFloat
    let airDur: CGFloat
    let landDur: CGFloat
    let fromX: CGFloat
    let fromY: CGFloat
    let toX: CGFloat
    let toY: CGFloat
    let vx: CGFloat
    let vy0: CGFloat
    let g: CGFloat
    let wiggle: Bool
}

// Measure full horizontal strokes between turning points. Counting individual
// mouse events would give trackpads and coalesced events different gestures.
private struct PetFoodShake {
    private var left = CGPoint(x: 0, y: 0)
    private var right = CGPoint(x: 0, y: 0)
    private var startY: CGFloat = 0
    private var started: CGFloat = -.infinity
    private var lastMove: CGFloat = -.infinity
    private var direction = 0
    private var strokes = 0

    private func inTime(at now: CGFloat) -> Bool {
        now - lastMove <= 0.30 && now - started <= 0.75
    }

    // Show the supply on the first return stroke. Only the third stroke pours.
    func isPrimed(at now: CGFloat) -> Bool { strokes == 2 && inTime(at: now) }

    mutating func sample(_ point: CGPoint, at now: CGFloat) -> Bool {
        guard inTime(at: now), abs(point.y - startY) <= 22 else {
            self = PetFoodShake(left: point, right: point, startY: point.y, started: now, lastMove: now)
            return false
        }
        // A shake can start at the midpoint. Remember both ends until the
        // first full stroke, then only count reversals from the latest peak.
        if direction <= 0, point.x - left.x >= max(32, 2 * abs(point.y - left.y)) {
            direction = 1
        } else if direction >= 0, right.x - point.x >= max(32, 2 * abs(point.y - right.y)) {
            direction = -1
        } else {
            if point.x < left.x { left = point; lastMove = now }
            if point.x > right.x { right = point; lastMove = now }
            return false
        }
        left = point
        right = point
        lastMove = now
        strokes += 1
        return strokes == 3
    }
}

// One scattering of kibble can serve two pets, one on each side. The food
// belongs to the ledge, so it stays put if a visitor's route is interrupted.
struct PetKibble: Equatable {
    // Both limits count individual pieces, including those still in flight.
    static let capacity = 9
    static let servingSize = 3
    static let stagger: CGFloat = 0.045
    static let biteReach: CGFloat = 5
    let id: Int
    let ledgeId: String
    let origin: CGPoint
    var landing: CGPoint
    var sharedWith: Int?
    var age: CGFloat = 0
    var initialPieces = Self.servingSize
    var eaten = 0
    var remaining: Int { initialPieces - eaten }
    var retryAt: CGFloat = 0
    var expiresAt: CGFloat = 14
    var bouncedAt: CGFloat?

    var fallTime: CGFloat { min(1.05, max(0.20, sqrt(2 * max(0, landing.y - origin.y) / 1800))) }
    var landedAt: CGFloat { fallTime + 0.32 }
    var groundedPieces: Int {
        guard age >= fallTime else { return 0 }
        return min(remaining, 1 + Int((age - fallTime) / Self.stagger))
    }
    static let biteInterval: CGFloat = 0.34
    static let eatDuration: CGFloat = CGFloat(servingSize) * biteInterval + 0.55
}

struct PetMeal: Equatable {
    let foodID: Int
    let spot: CGFloat
    let facing: CGFloat
    var pullingIn = false
}

// Pointer events can arrive much faster than our 45 Hz clock. Recognize
// two quick reversals even when the toy ends up exactly where it started.
private struct PetToyMotion {
    private var anchor: CGPoint?
    private var direction: CGPoint?
    private var movedAt: CGFloat = -.infinity
    private var turnedAt: CGFloat = -.infinity
    private var playedAt: CGFloat = -.infinity
    private var pending = false

    mutating func sample(_ point: CGPoint, at now: CGFloat) {
        guard let anchor else { anchor = point; return }
        let x = point.x - anchor.x, y = point.y - anchor.y
        let length = hypot(x, y)
        guard length >= 5 else { return }
        let next = CGPoint(x: x / length, y: y / length)
        if now - movedAt > 0.23 {
            turnedAt = -.infinity
        } else if let direction, next.x * direction.x + next.y * direction.y < -0.5 {
            if now - turnedAt <= 0.32 && now - playedAt >= 0.45 {
                pending = true
                playedAt = now
                turnedAt = -.infinity
            } else {
                turnedAt = now
            }
        }
        self.anchor = point
        direction = next
        movedAt = now
    }

    mutating func takeJiggle(at now: CGFloat) -> Bool {
        defer { pending = false }
        return pending && now - playedAt <= 0.2
    }
}

struct PetCursorResponse: Equatable {
    static let perkDuration: CGFloat = 0.20
    static let attentionRadius: CGFloat = 64
    var follows: Bool
    var elapsed: CGFloat = 0
    var turnDelay: CGFloat = 0
    var firstPoint: CGPoint?
    var lastPlay: CGPoint?
    var sharedAt: CGPoint?
    var pawTime: CGFloat = 0
    var recovery: CGFloat = 0
    var chaseTime: CGFloat = 0
    var greeted = false
}

struct PetToySwap: Equatable {
    static let showDelay: CGFloat = 0.08
    static let duration: CGFloat = 0.65
    static let holdRadius: CGFloat = 56
    static let moveTolerance: CGFloat = 24
    let targetId: Int
    var anchor: CGPoint
    var elapsed: CGFloat = 0

    var progress: CGFloat {
        guard elapsed > Self.showDelay else { return 0 }
        return min(1, (elapsed - Self.showDelay) / max(0.01, Self.duration - Self.showDelay))
    }
    var visible: Bool { elapsed >= Self.showDelay }
}

struct PetCritter: Equatable {
    let id: Int
    let breed: PetBreed
    var ledgeId: String
    var x: CGFloat
    var y: CGFloat
    var vx: CGFloat = 0
    var gait: PetGait = .stroll
    var stridePx: CGFloat = 0
    var turnTimer: CGFloat = 0
    var turnDur: CGFloat = 0.11
    var isOffstage: Bool { state == .hide }
    var facing: CGFloat = 1
    var state: PetState = .idle
    var stateTimer: CGFloat = 2.0
    var animTime: CGFloat = 0
    var blinkCooldown: CGFloat = 3.0
    var blinkLeft: CGFloat = 0
    var vaultCooldown: CGFloat = 0
    var walkStallTime: CGFloat = 0
    var lastStepX: CGFloat = 0
    var vault: PetVaultMotion?
    var climb: PetClimbMotion?
    var leap: PetLeapMotion?
    var routineQueue: [PetRoutineStep] = []
    var drives: PetDrives = PetDrives()
    var beliefs: [String: PetLedgeBelief] = [:]
    var curiosityTargetLedgeId: String?
    var socialCooldowns: [Int: CGFloat] = [:]
    var visitingPal = false
    var meal: PetMeal?
    var cursorResponse: PetCursorResponse?
    var encounter: PetEncounter?
    var intent: String = "idle"
    var targetX: CGFloat?
    var path: [PetLink] = []
    var activeLink: PetLink?
    var fleeing: Bool = false
    var emote: PetEmote?
    var squash: CGFloat = 0
    var hopZ: CGFloat = 0
    var hopVz: CGFloat = 0
    var inTransit: Bool { state == .climb || state == .leap || state == .vault }
    // A pounce uses the normal leap animation without a link to another pane.
    // It can still be airborne after the pointer leaves.
    var cursorHop: PetLeapMotion? { state == .leap && activeLink == nil ? leap : nil }

    var kind: PetBreed.Kind { breed.kind }
    // Aim at the visible head, not the anchor between the feet. On a crowded
    // rim two noses can be much closer together than their centers.
    func distanceToFace(from point: CGPoint) -> CGFloat {
        let low = state == .loaf || state == .lieDown || state == .crouch
        let faceY = y + hopZ - (low ? 14 : state == .sit ? 34 : 25)
        return hypot(point.x - (x + facing * 15), point.y - faceY)
    }
    func distanceToBody(from point: CGPoint) -> CGFloat {
        let low = state == .loaf || state == .lieDown || state == .crouch
        let centerY = y + hopZ - (low ? 14 : 24)
        return min(distanceToFace(from: point), hypot(point.x - x, point.y - centerY))
    }
    var energy: CGFloat {
        get { drives.energy }
        set { drives.energy = newValue }
    }
}

// MARK: - 5-Layer Manifold Ecosystem Simulation Engine

/// The desktop overlay and browser use this same simulation. Hosts supply
/// measurements, input and a clock, and never choose how a pet moves.
///
/// Architecture:
/// 1. Spatial Manifold & Affordance Field (ledges, portals, warmth/chime/elevation/vantage/crowding)
/// 2. Strict Local Sensory Field (*Umwelt* — zero global director, zero ghost startles)
/// 3. Static Breed Character Profiles + Continuous Homeostatic Drives + Online Prediction-Error Curiosity
/// 4. Ledge spacing, reserved crossings, social encounters and posture transitions
/// 5. Breed-specific poses, movement cycles and synchronized paw gestures
final class PetSimulation {
    static let tickInterval = 1.0 / 45.0
    static let maxPetsPerWorkspace = 6

    // A 64 × 52 sprite gets a little wider on landing and rises during a hop.
    // Keep this much room between centers, even across adjacent pane seams.
    static let bodySpacing: CGFloat = 68
    private static let bodyHeight: CGFloat = 64
    static let spawnOrder: [PetBreed] = [.siberian, .sheltie, .americanShorthair, .corgi, .tabby, .shiba]

    private struct RNG {
        var state: UInt64
        init(seed: UInt64) { state = seed == 0 ? 0x9e3779b97f4a7c15 : seed }
        mutating func nextUnit() -> CGFloat {
            state = state &* 6364136223846793005 &+ 1442695040888963407
            let val = Double((state >> 11) & 0x1fffffffffffff) / Double(0x20000000000000)
            return CGFloat(val)
        }
        mutating func range(_ a: CGFloat, _ b: CGFloat) -> CGFloat {
            a + nextUnit() * (b - a)
        }
    }

    private struct WorkspaceWorld {
        var critters: [PetCritter] = []
        var vfx: [PetVfx] = []
        var kibble: [PetKibble] = []
        var nextFoodID = 1
        var nextCritterId = 1
        var curiositySpikes = 0
        var surfaces: [String: CGRect] = [:]
        var waitingForLanding = false

        var availablePieces: Int {
            kibble.reduce(PetKibble.capacity) { $0 - $1.remaining }
        }

        func pieces(on id: String) -> Int {
            kibble.reduce(0) { $0 + ($1.ledgeId == id ? $1.groundedPieces : 0) }
        }

        func dinnerUrgency(on id: String) -> CGFloat {
            CGFloat(pieces(on: id)) / CGFloat(PetKibble.capacity)
        }
    }

    private var rng: RNG
    private var worlds: [String: WorkspaceWorld] = [:]
    private(set) var currentWorkspaceKey: String = ""
    private(set) var stageSize: CGSize = .zero
    private(set) var ledges: [PetLedge] = []
    private(set) var shafts: [PetShaft] = []
    private(set) var links: [PetLink] = []
    private var yMin: CGFloat = 0
    private var yMax: CGFloat = 1
    private var simClock: CGFloat = 0
    private var lastLayoutTime: CGFloat = -1
    private var consecutiveDragUpdates: Int = 0

    static let kibbleJarDuration: CGFloat = 0.90

    private(set) var pointer: CGPoint?
    private var pointerPane: String?
    private var pointerEnteredAt: CGFloat = 0
    private var pointerMovedAt: CGFloat = -.infinity
    private var lastMovedPoint: CGPoint?
    private(set) var lockedPetId: Int?
    private(set) var lockedToy: PetCursor?
    private(set) var toySwap: PetToySwap?
    private var toyMotion = PetToyMotion()
    private var foodShake = PetFoodShake()
    private var kibbleJarUntil: CGFloat = 0
    private var emptyShakeUntil: CGFloat = 0

    #if !os(WASI)
    convenience init() {
        self.init(seed: UInt64(bitPattern: Int64(Date().timeIntervalSinceReferenceDate * 1000)))
    }
    #endif

    init(seed: UInt64) {
        self.rng = RNG(seed: seed)
    }

    var critters: [PetCritter] {
        worlds[currentWorkspaceKey]?.critters ?? []
    }

    var needsFrames: Bool {
        guard let world = worlds[currentWorkspaceKey] else { return false }
        return !world.vfx.isEmpty || !world.kibble.isEmpty || world.critters.contains { !$0.isOffstage }
    }

    var kibble: [PetKibble] { worlds[currentWorkspaceKey]?.kibble ?? [] }
    var availablePieces: Int { worlds[currentWorkspaceKey]?.availablePieces ?? PetKibble.capacity }
    var shakingEmptyJar: Bool { simClock < emptyShakeUntil && availablePieces == 0 }
    var showingKibbleJar: Bool {
        pointer != nil && (simClock < kibbleJarUntil || foodShake.isPrimed(at: simClock))
    }
    var pointingAtKibble: Bool {
        guard let id = pointerPane else { return false }
        return kibble.contains { $0.ledgeId == id }
    }

    private var stagePaneBounds: CGRect? {
        guard let first = ledges.first?.surface else { return nil }
        var minX = first.minX, minY = first.minY, maxX = first.maxX, maxY = first.maxY
        for l in ledges.dropFirst() {
            minX = min(minX, l.surface.minX)
            minY = min(minY, l.surface.minY)
            maxX = max(maxX, l.surface.maxX)
            maxY = max(maxY, l.surface.maxY)
        }
        // Include each pane's top header bar, bottom status footer, and outer
        // border without bleeding into the left sidebar or window titlebar (y < 34).
        let left = max(0, minX - 4)
        let topFloor: CGFloat = minY >= 34 ? 34 : 0
        let top = max(topFloor, minY - 36)
        let right = stageSize.width > 0 ? min(stageSize.width, maxX + 18) : maxX + 18
        let bottom = stageSize.height > 0 ? min(stageSize.height, maxY + 34) : maxY + 34
        return CGRect(x: left, y: top, width: max(0, right - left), height: max(0, bottom - top))
    }

    func isInPaneGap(_ point: CGPoint) -> Bool {
        guard let bounds = stagePaneBounds, bounds.contains(point) else { return false }
        return !ledges.contains { $0.surface.contains(point) }
    }

    var vfx: [PetVfx] {
        worlds[currentWorkspaceKey]?.vfx ?? []
    }

    var curiositySpikeCount: Int {
        worlds[currentWorkspaceKey]?.curiositySpikes ?? 0
    }

    func retainWorkspaces(_ liveKeys: Set<String>) {
        if !liveKeys.contains(currentWorkspaceKey) { pointerLeft() }
        worlds = worlds.filter { liveKeys.contains($0.key) }
    }

    func resetWorkspace(_ workspaceKey: String) {
        if workspaceKey == currentWorkspaceKey { pointerLeft() }
        worlds.removeValue(forKey: workspaceKey)
    }

    func pointerMoved(to point: CGPoint) {
        guard point.x.isFinite && point.y.isFinite else { pointerLeft(); return }
        if let prev = lastMovedPoint {
            if hypot(point.x - prev.x, point.y - prev.y) >= 4 {
                pointerMovedAt = simClock
                lastMovedPoint = point
            }
        } else {
            pointerMovedAt = simClock
            lastMovedPoint = point
        }
        pointer = point
        updatePointerPane()
        guard let id = pointerPane else { return }
        if foodShake.sample(point, at: simClock), let l = ledge(for: id) {
            dropKibble(at: point, on: l)
            foodShake = PetFoodShake()
            toyMotion = PetToyMotion()
        } else if !showingKibbleJar {
            toyMotion.sample(point, at: simClock)
        }
    }

    func pointerLeft() {
        pointer = nil
        endPlaySession()
    }

    private func endPlaySession() {
        pointerPane = nil
        lockedPetId = nil
        lockedToy = nil
        toySwap = nil
        kibbleJarUntil = 0
        emptyShakeUntil = 0
        lastMovedPoint = nil
        toyMotion = PetToyMotion()
        foodShake = PetFoodShake()
        guard var world = worlds[currentWorkspaceKey] else { return }
        var changed = false
        for i in world.critters.indices where world.critters[i].cursorResponse != nil {
            endCursorResponse(&world.critters[i])
            changed = true
        }
        if changed { worlds[currentWorkspaceKey] = world }
    }

    // Keep the active toy locked as the pointer moves between inactive panes
    // and across the dividers or headers separating them. Clicking, leaving
    // the pane area, or entering the active pane restores the work cursor.
    private func updatePointerPane() {
        guard let point = pointer else {
            endPlaySession()
            return
        }
        if let hit = ledges.first(where: { $0.surface.contains(point) }) {
            if hit.active {
                endPlaySession()
                return
            }
            if hit.id != pointerPane {
                pointerPane = hit.id
                foodShake = PetFoodShake()
                toySwap = nil
                if lockedPetId == nil {
                    pointerEnteredAt = simClock
                    toyMotion = PetToyMotion()
                }
            }
            return
        }
        if isInPaneGap(point) {
            pointerPane = nil
            foodShake = PetFoodShake()
            toySwap = nil
            return
        }
        endPlaySession()
    }

    func updateLayout(
        workspaceKey: String,
        stageSize: CGSize,
        panes: [PetPaneInput],
        dividers: [PetDividerInput],
        now: CGFloat? = nil
    ) {
        guard !workspaceKey.isEmpty, stageSize.width > 0, stageSize.height > 0 else { return }
        let ts = now ?? simClock
        let sameWorkspace = workspaceKey == currentWorkspaceKey
        if !sameWorkspace { pointerLeft() }
        let oldYs: [String: CGFloat]? = sameWorkspace ? Dictionary(uniqueKeysWithValues: ledges.map { ($0.id, $0.y) }) : nil
        let prevActiveIds: Set<String> = sameWorkspace ? Set(ledges.compactMap { $0.active ? $0.id : nil }) : []
        let dragDt: CGFloat = (sameWorkspace && lastLayoutTime >= 0) ? clamp(ts - lastLayoutTime, 0.012, 0.12) : 0.016
        let rapidUpdate = sameWorkspace && lastLayoutTime >= 0 && (ts - lastLayoutTime) < 0.2
        if rapidUpdate {
            consecutiveDragUpdates += 1
        } else {
            consecutiveDragUpdates = 0
        }
        let isLikelyDrag = rapidUpdate && consecutiveDragUpdates >= 2

        currentWorkspaceKey = workspaceKey
        self.stageSize = stageSize
        lastLayoutTime = ts

        buildNavGraph(panes: panes, dividers: dividers)

        var world = worlds[workspaceKey] ?? WorkspaceWorld()
        let surfaces = Dictionary(uniqueKeysWithValues: ledges.map { ($0.id, $0.surface) })
        let previousCount = world.critters.count

        // Grow the roster when a split opens up room for the next breed. Keep
        // everyone (including sheltered pets) through focus changes and merges.
        let inactiveLedges = ledges.filter { !$0.active }
        let capacity = min(Self.maxPetsPerWorkspace, inactiveLedges.count)
        while world.critters.count < capacity {
            guard let home = inactiveLedges.first(where: { l in
                !world.critters.contains { $0.ledgeId == l.id }
            }) else { break }
            spawnCritter(into: &world, breed: Self.spawnOrder[world.critters.count], ledge: home)
        }

        // Never serve food on top of a newly focused terminal or in a
        // different pane after a merge. Status-only refreshes keep the meal.
        for food in world.kibble where ledge(for: food.ledgeId)?.active != false ||
            world.surfaces[food.ledgeId] != surfaces[food.ledgeId] {
            clearKibble(&world, id: food.id)
        }
        syncCrittersToMovedLedges(&world, oldYs: isLikelyDrag ? oldYs : nil, dragDt: dragDt)

        // A focus or status change doesn't create a new place to stand. In
        // particular, never redistribute the residents of an unchanged pane.
        if world.surfaces != surfaces || previousCount != world.critters.count {
            reconcileLayout(&world)
            world.surfaces = surfaces
        }
        // Find real routes only after everyone displaced by a resize has a seat.
        // Switching workspaces is quiet, even if focus changed while away.
        let activeIds = Set(ledges.compactMap { $0.active ? $0.id : nil })
        evacuateActivePanes(&world, newlyActiveIds: sameWorkspace ? activeIds.subtracting(prevActiveIds) : [])
        tickEncounters(&world, dt: 0)
        worlds[workspaceKey] = world
        updatePointerPane()
    }

    func step(dt rawDt: CGFloat) {
        guard !currentWorkspaceKey.isEmpty, var world = worlds[currentWorkspaceKey] else { return }
        let dt = min(0.05, max(0, rawDt))
        guard dt > 0 else { return }
        simClock += dt

        for i in world.critters.indices {
            world.critters[i].lastStepX = world.critters[i].x
            updateSensoryAndDrives(&world, index: i, dt: dt)
        }

        if !world.kibble.isEmpty { updateKibble(&world, dt: dt) }
        respondToPointer(&world, dt: dt)

        // Social encounters can change a walk into a greeting before either pet takes a step.
        resolvePairwiseEncounters(&world, dt: dt)

        for i in world.critters.indices {
            advanceCritter(&world, index: i, dt: dt)
        }

        // A resize can temporarily leave too little room beside a reserved
        // flight. Finish that layout once the pets have their feet down.
        if world.waitingForLanding && !world.critters.contains(where: { $0.inTransit }) {
            reconcileLayout(&world)
            evacuateActivePanes(&world, newlyActiveIds: [])
        }

        // Update transient VFX
        for i in stride(from: world.vfx.count - 1, through: 0, by: -1) {
            world.vfx[i].t += dt
            world.vfx[i].x += world.vfx[i].vx * dt
            world.vfx[i].y += world.vfx[i].vy * dt
            if world.vfx[i].kind == .crumb {
                world.vfx[i].vy += 230 * dt
            } else if world.vfx[i].kind == .dust {
                world.vfx[i].vy += 85 * dt
            } else if world.vfx[i].kind == .sparkleCat || world.vfx[i].kind == .sparkleDog {
                world.vfx[i].vx *= max(0, 1 - dt * 3.5)
                world.vfx[i].vy *= max(0, 1 - dt * 3.5)
            }
            if world.vfx[i].t >= world.vfx[i].dur {
                world.vfx.remove(at: i)
            }
        }

        worlds[currentWorkspaceKey] = world
    }

    // MARK: - Layer 1: Spatial Manifold & Affordance Field

    func ledge(for id: String) -> PetLedge? {
        ledges.first { $0.id == id }
    }

    func findProjectedShadowLedge(x: CGFloat, footY: CGFloat) -> PetLedge? {
        var best: PetLedge?
        var bestDy = CGFloat.infinity
        for l in ledges {
            if x < l.rawX0 - 10 || x > l.rawX1 + 10 { continue }
            let dy = l.y - footY
            if dy >= -4 && dy < bestDy {
                bestDy = dy
                best = l
            }
        }
        return best
    }

    private func warmth(of ledge: PetLedge) -> CGFloat {
        switch ledge.status {
        case .working: return 1.0
        case .result: return 0.35
        case .ready: return 0.15
        case .shell: return 0.05
        }
    }

    private func chime(of ledge: PetLedge) -> CGFloat {
        ledge.status == .result ? 1.0 : 0.0
    }

    private func elevation(of ledge: PetLedge) -> CGFloat {
        let span = max(1, yMax - yMin)
        return clamp((yMax - ledge.y) / span, 0, 1)
    }

    private func vantage(on ledge: PetLedge, x: CGFloat) -> CGFloat {
        let span = max(1, ledge.x1 - ledge.x0)
        let u = clamp((x - ledge.x0) / span, 0, 1)
        return abs(u - 0.5) * 2
    }

    private func occupancy(in world: WorkspaceWorld, on ledgeId: String, excludeId: Int) -> CGFloat {
        let count = world.critters.filter { $0.id != excludeId && $0.ledgeId == ledgeId && $0.state != .hide }.count
        return clamp(CGFloat(count) / 3.0, 0, 1)
    }

    private func buildNavGraph(panes: [PetPaneInput], dividers: [PetDividerInput]) {
        ledges = panes.compactMap { p in
            guard p.rect.width >= 40, p.rect.height >= 40 else { return nil }
            let y = round(p.rect.maxY)
            let pad = min(Self.bodySpacing / 2, p.rect.width / 2)
            let x0 = p.rect.minX + pad
            let x1 = p.rect.maxX - pad
            return PetLedge(
                id: p.id, surface: p.rect, x0: x0, x1: x1,
                rawX0: p.rect.minX, rawX1: p.rect.maxX,
                y: y, active: p.active, status: p.status
            )
        }
        yMin = ledges.map { $0.y }.min() ?? 0
        yMax = ledges.map { $0.y }.max() ?? 1

        shafts = dividers.compactMap { d in
            guard d.isVertical else { return nil }
            return PetShaft(id: d.id, x: d.rect.midX, y0: d.rect.minY, y1: d.rect.maxY)
        }

        var built: [PetLink] = []
        for i in ledges.indices {
            for j in ledges.indices where i != j {
                let a = ledges[i]
                let b = ledges[j]

                let rightGap = b.rawX0 - a.rawX1
                let leftGap = a.rawX0 - b.rawX1
                let isAdjLR = rightGap >= -2 && rightGap <= 18
                let isAdjRL = leftGap >= -2 && leftGap <= 18

                if isAdjLR || isAdjRL {
                    let ax = isAdjLR ? a.x1 : a.x0
                    let bx = isAdjLR ? b.x0 : b.x1
                    let dy = b.y - a.y
                    let absDy = abs(dy)
                    let seamX = isAdjLR ? (a.rawX1 + b.rawX0) * 0.5 : (b.rawX1 + a.rawX0) * 0.5

                    if absDy <= 10 {
                        let aMin = a.rawX0 + 10
                        let aMax = max(aMin, a.rawX1 - 10)
                        let bMin = b.rawX0 + 10
                        let bMax = max(bMin, b.rawX1 - 10)
                        let stepFromX = clamp(isAdjLR ? seamX - 10 : seamX + 10, aMin, aMax)
                        let stepToX = clamp(isAdjLR ? seamX + 10 : seamX - 10, bMin, bMax)
                        built.append(PetLink(
                            kind: .seam, from: a.id, to: b.id, dividerId: nil,
                            fromX: stepFromX, fromY: a.y, toX: stepToX, toY: b.y,
                            seamX: seamX, dy: dy, dist: abs(stepToX - stepFromX)
                        ))
                    } else {
                        if let shaft = shafts.first(where: {
                            abs($0.x - seamX) <= 14 &&
                            $0.y0 <= min(a.y, b.y) + 36 &&
                            $0.y1 >= max(a.y, b.y) - 36
                        }) {
                            built.append(PetLink(
                                kind: .climb, from: a.id, to: b.id, dividerId: shaft.id,
                                fromX: ax, fromY: a.y, toX: bx, toY: b.y,
                                seamX: shaft.x, dy: dy, dist: absDy + 24
                            ))
                        }
                        built.append(PetLink(
                            kind: dy > 0 ? .drop : .leap, from: a.id, to: b.id, dividerId: nil,
                            fromX: ax, fromY: a.y, toX: bx, toY: b.y,
                            seamX: seamX, dy: dy, dist: hypot(bx - ax, dy)
                        ))
                    }
                }

                // A horizontal split has no vertical handle. The lower pane's
                // sides still reach the shelf above it. Mount where they meet,
                // even when one of the two panes is much wider than the other.
                let lo = max(a.x0, b.x0), hi = min(a.x1, b.x1)
                let dy = b.y - a.y
                guard lo <= hi, abs(dy) > 10, !isAdjLR && !isAdjRL else { continue }
                let upper = dy > 0 ? a : b, lower = dy > 0 ? b : a
                let gap = lower.surface.minY - upper.y
                for left in [true, false] {
                    let edge = left ? lower.rawX0 : lower.rawX1
                    let foot = left ? lo : hi
                    guard abs(foot - edge) <= Self.bodySpacing / 2 + 14 else { continue }
                    let shaft = shafts.first {
                        abs($0.x - edge) <= 14 && $0.y0 <= upper.y + 36 && $0.y1 >= lower.y - 36
                    }
                    // Without a continuous divider, bridge only adjacent
                    // rows. Allow room for the tab strip and prompt header.
                    let adjacent = (-2...120).contains(gap) && !ledges.contains {
                        $0.id != a.id && $0.id != b.id && $0.y > upper.y && $0.y <= lower.surface.minY &&
                        $0.rawX0 <= foot && foot <= $0.rawX1
                    }
                    guard shaft != nil || adjacent else { continue }
                    let rail = shaft?.x ?? foot
                    built.append(PetLink(
                        kind: .climb, from: a.id, to: b.id, dividerId: shaft?.id,
                        fromX: foot, fromY: a.y, toX: foot, toY: b.y,
                        seamX: clamp(rail, Self.bodySpacing / 2, stageSize.width - Self.bodySpacing / 2),
                        dy: dy, dist: abs(dy) + 20
                    ))
                    // Short, diagonal hops are also possible here. canUseLink
                    // checks the actual rise, drop and gap for each breed.
                    if adjacent && hi - lo >= 36 {
                        let landing = foot + (left ? 1 : -1) * min(52, (hi - lo) / 2)
                        built.append(PetLink(
                            kind: dy > 0 ? .drop : .leap, from: a.id, to: b.id, dividerId: nil,
                            fromX: foot, fromY: a.y, toX: landing, toY: b.y,
                            seamX: foot, dy: dy, dist: hypot(landing - foot, dy)
                        ))
                    }
                }
            }
        }
        links = built
    }

    private func canUseLink(_ breed: PetBreed, _ link: PetLink) -> Bool {
        switch link.kind {
        case .seam: return true
        case .climb: return breed.canClimb
        case .drop: return link.dy > 0 && link.dy <= breed.maxStepDown && abs(link.toX - link.fromX) <= breed.maxJumpGap
        case .leap: return link.dy < 0 && (-link.dy) <= breed.maxStepUp && abs(link.toX - link.fromX) <= breed.maxJumpGap
        }
    }

    private func findPath(
        breed: PetBreed,
        startLedgeId: String,
        maxCrossings: Int = .max,
        canCross: (PetLink?, PetLink) -> Bool = { _, _ in true },
        isTarget: (String) -> Bool
    ) -> [PetLink]? {
        var dist: [String: CGFloat] = [startLedgeId: 0]
        var prev: [String: (fromId: String, link: PetLink)] = [:]
        var queue: [(id: String, cost: CGFloat, hops: Int)] = [(startLedgeId, 0, 0)]

        while !queue.isEmpty {
            queue.sort { $0.cost < $1.cost }
            let cur = queue.removeFirst()
            if cur.cost > (dist[cur.id] ?? .infinity) { continue }

            if cur.id != startLedgeId && isTarget(cur.id) {
                var path: [PetLink] = []
                var k = cur.id
                while let step = prev[k] {
                    path.insert(step.link, at: 0)
                    k = step.fromId
                }
                return path
            }

            guard cur.hops < maxCrossings else { continue }
            for link in links where link.from == cur.id {
                guard canUseLink(breed, link), let target = ledge(for: link.to) else { continue }
                if target.active || !canCross(prev[cur.id]?.link, link) { continue }
                let kindPenalty: CGFloat = {
                    switch link.kind {
                    case .seam: return 0
                    case .drop: return 18
                    case .leap: return 28
                    case .climb: return 38
                    }
                }()
                let nextCost = cur.cost + link.dist + kindPenalty
                if nextCost < (dist[link.to] ?? .infinity) {
                    dist[link.to] = nextCost
                    prev[link.to] = (cur.id, link)
                    queue.append((link.to, nextCost, cur.hops + 1))
                }
            }
        }
        return nil
    }

    // A crossing reserves its entire path until touchdown. This also covers a cat
    // on a divider next to a walker whose pane has a different ID.
    private func crossingArea(_ link: PetLink) -> CGRect {
        let left = min(link.fromX, link.toX, link.seamX)
        let right = max(link.fromX, link.toX, link.seamX)
        // Maximum rise for a 0.62 s ballistic arc at 740 pt/s², plus climb dismounts.
        let rise: CGFloat = link.kind == .seam ? 3 : (link.kind == .climb ? 16 : 36)
        return CGRect(x: left, y: min(link.fromY, link.toY) - rise,
                      width: right - left, height: abs(link.dy) + rise + (link.kind == .climb ? 12 : 0))
    }

    private func occupiedArea(_ c: PetCritter) -> CGRect {
        if let hop = c.cursorHop { return cursorHopArea(hop) }
        if c.inTransit, let link = c.activeLink { return crossingArea(link) }
        return CGRect(x: c.x, y: c.y, width: 0, height: 0)
    }

    private func tooClose(_ a: CGRect, _ b: CGRect) -> Bool {
        a.minX < b.maxX + Self.bodySpacing && b.minX < a.maxX + Self.bodySpacing &&
        a.minY < b.maxY + Self.bodyHeight && b.minY < a.maxY + Self.bodyHeight
    }

    private func crossingIsClear(_ link: PetLink, for c: PetCritter, in world: WorkspaceWorld) -> Bool {
        pathIsClear(crossingArea(link), for: c, in: world)
    }

    private func pathIsClear(_ area: CGRect, for c: PetCritter, in world: WorkspaceWorld) -> Bool {
        world.critters.allSatisfy {
            $0.id == c.id || $0.isOffstage || !tooClose(area, occupiedArea($0))
        }
    }

    // Clip the whole walk to the first obstacle on this side. A free destination
    // beyond another pet isn't reachable on a single narrow ledge.
    private func reachableX(_ world: WorkspaceWorld, for c: PetCritter, toward x: CGFloat,
                            space: CGFloat = 0) -> CGFloat {
        var goal = x
        for other in world.critters where other.id != c.id && !other.isOffstage {
            let area = occupiedArea(other)
            guard c.y > area.minY - Self.bodyHeight, c.y < area.maxY + Self.bodyHeight else { continue }
            let gap = max(Self.bodySpacing, space)
            if goal > c.x && area.minX >= c.x {
                goal = min(goal, max(c.x, area.minX - gap))
            } else if goal < c.x && area.maxX <= c.x {
                goal = max(goal, min(c.x, area.maxX + gap))
            }
        }
        return goal
    }

    private func walkGoal(_ world: WorkspaceWorld, for c: PetCritter, on l: PetLedge, toward x: CGFloat) -> CGFloat {
        reachableX(world, for: c, toward: clamp(x, l.x0, l.x1), space: c.breed.personality.personalSpace + 26)
    }

    private func spawnCritter(into world: inout WorkspaceWorld, breed: PetBreed, ledge: PetLedge) {
        let p = breed.personality
        let id = world.nextCritterId
        world.nextCritterId += 1
        let prefX = rng.range(ledge.x0 + 18, max(ledge.x0 + 18, ledge.x1 - 18))
        let x = clamp(prefX, ledge.x0, ledge.x1)

        var beliefs: [String: PetLedgeBelief] = [:]
        for l in ledges {
            beliefs[l.id] = PetLedgeBelief(
                warmth: warmth(of: l),
                chime: chime(of: l),
                occupancy: 0,
                familiarity: l.id == ledge.id ? 0.45 : 0.10,
                predictionError: 0
            )
        }

        var critter = PetCritter(
            id: id,
            breed: breed,
            ledgeId: ledge.id,
            x: x,
            y: ledge.y
        )
        critter.facing = rng.nextUnit() < 0.5 ? 1 : -1
        critter.state = breed.kind == .cat ? .sit : .idle
        critter.stateTimer = rng.range(1.2, 3.0)
        critter.animTime = rng.range(0, 6)
        critter.blinkCooldown = rng.range(2.2, 5.5)
        critter.lastStepX = x
        critter.drives = PetDrives(
            energy: rng.range(0.55, 0.90),
            curiosity: rng.range(0.28, 0.62),
            sociability: rng.range(0.25, 0.58) * (0.5 + p.socialPref * 0.6),
            playfulness: rng.range(0.20, 0.55) * (0.4 + p.playPref * 0.7),
            alertness: 0.14
        )
        critter.beliefs = beliefs
        critter.intent = "settle"
        world.critters.append(critter)
    }

    // MARK: - Layout Sync & Evacuation

    private func stopTravel(_ c: inout PetCritter) {
        c.vx = 0
        c.walkStallTime = 0
        c.turnTimer = 0
        c.activeLink = nil
        c.path = []
        c.targetX = nil
        c.climb = nil
        c.leap = nil
        c.vault = nil
        c.fleeing = false
        c.visitingPal = false
        c.meal = nil
        c.cursorResponse = nil
        c.routineQueue = []
        c.encounter = nil
    }

    // Only a change of geometry can exhaust the workspace's physical capacity.
    // Focus and pathfinding never remove a resident from the scene.
    private func shelter(_ c: inout PetCritter) {
        stopTravel(&c)
        c.state = .hide
        c.emote = nil
        c.hopZ = 0
        c.hopVz = 0
        c.intent = "offstage"
    }

    private func syncCrittersToMovedLedges(
        _ world: inout WorkspaceWorld,
        oldYs: [String: CGFloat]?,
        dragDt: CGFloat
    ) {
        for i in world.critters.indices {
            guard let l = ledge(for: world.critters[i].ledgeId) else {
                shelter(&world.critters[i])
                continue
            }
            let moved = world.surfaces[l.id] != l.surface
            if world.critters[i].isOffstage { continue }
            // Focus can change during a climb, seam crossing or pounce.
            // Finish a committed motion while its landing still exists.
            if let hop = world.critters[i].cursorHop {
                let area = cursorHopArea(hop)
                if (!l.active || hop.phase != .coil), l.y == hop.fromY, area.minX >= l.x0, area.maxX <= l.x1,
                   area.minY + 0.001 >= l.surface.minY + Self.bodyHeight { continue }
                settleCursorPet(&world.critters[i])
                world.critters[i].y = l.y
            }
            if let link = world.critters[i].activeLink {
                let route = [link] + world.critters[i].path
                if world.critters[i].inTransit, let target = ledge(for: link.to),
                   l.y == link.fromY, target.y == link.toY,
                   (l.rawX0...l.rawX1).contains(link.fromX),
                   (target.rawX0...target.rawX1).contains(link.toX) {
                    if world.critters[i].path.contains(where: { !links.contains($0) || ledge(for: $0.to)?.active != false }) {
                        world.critters[i].path = []
                    }
                    continue
                }
                if route.contains(where: { !links.contains($0) || ledge(for: $0.to)?.active != false }) {
                    if world.critters[i].inTransit {
                        // The landing disappeared. Recover on the surviving shelf.
                        world.critters[i].x = clamp(world.critters[i].x, l.x0, l.x1)
                        world.critters[i].y = l.y
                    }
                    stopTravel(&world.critters[i])
                    world.critters[i].state = .idle
                    world.critters[i].stateTimer = 0.6
                    world.critters[i].intent = "idle"
                }
            }
            guard moved else { continue }
            let state = world.critters[i].state
            let approachingSeam = world.critters[i].activeLink?.kind == .seam
            let lo = approachingSeam ? l.rawX0 + 6 : l.x0
            let hi = approachingSeam ? l.rawX1 - 6 : l.x1
            // A just-landed pet may still be walking inward from the seam.
            if state == .walk {
                world.critters[i].x = clamp(world.critters[i].x, l.rawX0 + 6, l.rawX1 - 6)
            } else {
                world.critters[i].x = clamp(world.critters[i].x, lo, hi)
            }
            world.critters[i].y = l.y
            if let tx = world.critters[i].targetX {
                world.critters[i].targetX = clamp(tx, lo, hi)
            }

            // Genuine live fast divider drag shock on this critter's own ledge
            if let oldY = oldYs?[l.id], !world.critters[i].fleeing,
               world.critters[i].cursorResponse == nil {
                let dy = l.y - oldY
                let dragVel = abs(dy) / max(0.012, dragDt)
                if abs(dy) > 8 && dragVel > 240 && state != .startle {
                    stopTravel(&world.critters[i])
                    world.critters[i].state = .startle
                    world.critters[i].stateTimer = 0.28
                    world.critters[i].vx = 0
                    world.critters[i].hopVz = -88
                    world.critters[i].squash = -0.32
                    world.critters[i].drives.alertness = 1.0
                    world.critters[i].emote = PetEmote(kind: .bang, t: 0, dur: 0.7)
                    world.critters[i].intent = "divider_drag"
                }
            }
        }
    }

    private func evacuateActivePanes(
        _ world: inout WorkspaceWorld,
        newlyActiveIds: Set<String>
    ) {
        for i in world.critters.indices {
            let c = world.critters[i]
            guard !c.isOffstage, !c.inTransit, let l = ledge(for: c.ledgeId) else { continue }
            if !l.active {
                // Work moved elsewhere. Release a waiting pet right where it
                // is, even if the pointer arrives before the next clock tick.
                if c.state == .aside || (c.fleeing && c.activeLink == nil) {
                    stopTravel(&world.critters[i])
                    world.critters[i].state = c.state == .aside ? (c.kind == .cat ? .loaf : .lieDown) : .sit
                    world.critters[i].stateTimer = 0.65
                    world.critters[i].emote = nil
                    world.critters[i].intent = "settle"
                }
                continue
            }
            guard !c.fleeing, c.state != .aside else { continue }
            leavePane(&world, index: i, on: l, startled: newlyActiveIds.contains(l.id))
        }
    }

    private func exitLink(_ world: WorkspaceWorld, for c: PetCritter, on l: PetLedge) -> PetLink? {
        var best: PetLink?
        var cost = CGFloat.infinity
        for link in links where link.from == l.id && canUseLink(c.breed, link) {
            guard ledge(for: link.to)?.active == false,
                  reachableX(world, for: c, toward: link.fromX) == link.fromX,
                  crossingIsClear(link, for: c, in: world) else { continue }
            let crowd = occupancy(in: world, on: link.to, excludeId: c.id)
            let score = abs(c.x - link.fromX) + link.dist + crowd * 135
            if score < cost { cost = score; best = link }
        }
        return best
    }

    // Prefer the corner away from a terminal's left-aligned prompt. Respect the
    // order of neighbors even when a whole row has to make room at once.
    private func quietSpot(_ world: WorkspaceWorld, for c: PetCritter, on l: PetLedge) -> CGFloat {
        let right = reachableX(world, for: c, toward: l.x1)
        if right == l.x1 { return right }
        let left = reachableX(world, for: c, toward: l.x0)
        return left == l.x0 ? left : right
    }

    // Reduced motion has no clock to complete a crossing. Project each pet
    // onto a real landing or a quiet corner without altering the live world.
    func restingCritters() -> [PetCritter] {
        guard var world = worlds[currentWorkspaceKey] else { return [] }
        for i in world.critters.indices {
            let c = world.critters[i]
            guard !c.isOffstage, let l = ledge(for: c.ledgeId) else { continue }
            let from = c.activeLink?.fromX ?? c.cursorHop?.fromX ?? c.vault?.fromX
            let x = c.inTransit ? (from ?? c.x) : c.x
            world.critters[i] = PetCritter(id: c.id, breed: c.breed, ledgeId: l.id, x: x, y: l.y,
                                           facing: c.facing, state: c.state == .sleep ? .sleep : .sit)
        }
        for i in world.critters.indices {
            var c = world.critters[i]
            guard !c.isOffstage, let l = ledge(for: c.ledgeId), l.active else { continue }
            if let link = exitLink(world, for: c, on: l), let target = ledge(for: link.to) {
                c.ledgeId = target.id
                c.y = target.y
                c.x = link.toX
                c.x = reachableX(world, for: c, toward: clamp(c.x, target.x0, target.x1))
            } else {
                c.x = quietSpot(world, for: c, on: l)
                c.state = .aside
            }
            world.critters[i] = c
        }
        return world.critters
    }

    private func leavePane(_ world: inout WorkspaceWorld, index i: Int, on l: PetLedge, startled: Bool = false) {
        var c = world.critters[i]
        let route = exitLink(world, for: c, on: l)
        let goal = route?.fromX ?? quietSpot(world, for: c, on: l)
        stopTravel(&c)
        c.emote = nil

        if !startled && route == nil && (abs(goal - c.x) <= 1 ||
            (c.state == .aside && (c.x == l.x0 || c.x == l.x1))) {
            // A sleeping neighbor or too-tall step may block the only exit.
            // Stay fully grounded in a low pose, checking for a gap at rest.
            c.state = .aside
            c.stateTimer = 0.45
            c.facing = c.x < l.surface.midX ? 1 : -1
            c.intent = "wait_for_gap"
        } else {
            c.fleeing = true
            c.gait = .bound
            c.activeLink = route
            c.targetX = goal
            c.intent = route == nil ? "make_room" : "evacuate_active"
            c.state = .walk
            if startled {
                c.state = .startle
                c.stateTimer = 0.22
                c.hopVz = -90
                c.squash = -0.32
                c.drives.alertness = 1.0
                c.emote = PetEmote(kind: .bang, t: 0, dur: 0.65)
            }
        }
        world.critters[i] = c
    }

    // A pane can disappear or shrink around several residents in a single update.
    // Keep clear positions and flights, then seat displaced pets in the remaining gaps.
    private func reconcileLayout(_ world: inout WorkspaceWorld) {
        var taken: [CGRect] = []
        var displaced: [Int] = []
        let order = world.critters.indices.sorted { world.critters[$0].inTransit && !world.critters[$1].inTransit }
        for i in order {
            let c = world.critters[i]
            let area = occupiedArea(c)
            if !c.isOffstage && !taken.contains(where: { tooClose(area, $0) }) {
                taken.append(area)
            } else {
                shelter(&world.critters[i])
                displaced.append(i)
            }
        }
        // Fill and, if needed, repack background shelves first. After a
        // merge, keep any remaining pets visible on the working shelf.
        for homes in [ledges.filter { !$0.active }, ledges.filter { $0.active }] {
            seatDisplaced(&world, indices: displaced, on: homes, taken: &taken)
        }
        world.waitingForLanding = world.critters.contains(where: { $0.isOffstage }) &&
            world.critters.contains(where: { $0.inTransit })
    }

    private func seatDisplaced(_ world: inout WorkspaceWorld, indices: [Int], on homes: [PetLedge],
                               taken: inout [CGRect]) {
        for i in indices where world.critters[i].isOffstage {
            let c = world.critters[i]
            let pal = world.critters.first { $0.breed == c.breed.preferredPal && !$0.isOffstage && !$0.fleeing }
            var best: (ledge: PetLedge, x: CGFloat, score: CGFloat)?
            for l in homes {
                let nearby = taken.filter { l.y > $0.minY - Self.bodyHeight && l.y < $0.maxY + Self.bodyHeight }
                let center = (l.x0 + l.x1) / 2
                let here = c.ledgeId == l.id
                let preferred = here ? clamp(c.x, l.x0, l.x1) : center
                var candidates = [preferred, center, l.x0, l.x1]
                for r in nearby {
                    candidates += [r.minX - Self.bodySpacing, r.maxX + Self.bodySpacing, r.minX - 88, r.maxX + 88]
                }
                for x in candidates where x >= l.x0 && x <= l.x1 {
                    let area = CGRect(x: x, y: l.y, width: 0, height: 0)
                    guard !nearby.contains(where: { tooClose(area, $0) }) else { continue }
                    let closest = nearby.map { max($0.minX - x, x - $0.maxX) }.min() ?? 120
                    var score = min(closest, 120) - abs(x - preferred) * 0.1 + (here ? 80 : 0)
                    if let pal, pal.ledgeId == l.id && abs(pal.x - x) <= 110 { score += 70 }
                    if score > best?.score ?? -.infinity { best = (l, x, score) }
                }
            }

            if let best {
                place(&world.critters[i], on: best.ledge, at: best.x)
                taken.append(occupiedArea(world.critters[i]))
            } else {
                // A series of small gaps may add up to room for another pet.
                // Repack only on a layout change, never push a sleeper during a walk.
                for l in homes {
                    let residents = world.critters.indices.filter {
                        let other = world.critters[$0]
                        return other.ledgeId == l.id && !other.isOffstage && !other.inTransit
                    }
                    guard !residents.isEmpty, l.x1 - l.x0 >= CGFloat(residents.count) * Self.bodySpacing else { continue }
                    let group = (residents + [i]).sorted { world.critters[$0].x < world.critters[$1].x }
                    let others = world.critters.filter { !$0.isOffstage && ($0.ledgeId != l.id || $0.inTransit) }.map(occupiedArea)
                    let positions = group.indices.map { lerp(l.x0, l.x1, CGFloat($0) / CGFloat(residents.count)) }
                    guard positions.allSatisfy({ x in
                        !others.contains { tooClose(CGRect(x: x, y: l.y, width: 0, height: 0), $0) }
                    }) else { continue }
                    for (j, x) in zip(group, positions) {
                        if j == i { place(&world.critters[j], on: l, at: x) }
                        else { world.critters[j].x = x }
                    }
                    taken = world.critters.filter { !$0.isOffstage }.map(occupiedArea)
                    break
                }
            }
        }
    }

    private func place(_ c: inout PetCritter, on ledge: PetLedge, at x: CGFloat) {
        c.ledgeId = ledge.id
        c.x = x
        c.y = ledge.y
        c.state = .idle
        c.stateTimer = rng.range(0.9, 2.2)
        c.intent = "settle"
    }

    // MARK: - Layer 2 & 3: Strict Local Umwelt, Homeostasis & Prediction-Error Curiosity

    private func canPerceiveLedge(_ c: PetCritter, _ target: PetLedge) -> Bool {
        if c.ledgeId == target.id { return true }
        let directlyLinked = links.contains { $0.from == c.ledgeId && $0.to == target.id }
        guard directlyLinked else { return false }
        let dx = min(abs(c.x - target.rawX0), abs(c.x - target.rawX1))
        let dy = abs(c.y - target.y)
        return dx <= 240 && dy <= 180
    }

    private func canSeeCritter(_ c: PetCritter, _ other: PetCritter) -> Bool {
        if c.id == other.id || other.state == .hide { return false }
        let dx = other.x - c.x
        let dy = other.y - c.y
        let dist = hypot(dx, dy)
        if dist > 280 || abs(dy) > 105 { return false }
        let inFront = dx * c.facing >= -18
        return inFront || dist <= 150
    }

    private func novelty(of critter: PetCritter, ledgeId: String) -> CGFloat {
        guard let b = critter.beliefs[ledgeId] else { return 0.5 }
        return clamp(0.55 * (1 - b.familiarity) + 0.95 * b.predictionError, 0, 1)
    }

    private func updateSensoryAndDrives(_ world: inout WorkspaceWorld, index i: Int, dt: CGFloat) {
        guard world.critters[i].state != .hide else { return }
        let p = world.critters[i].breed.personality

        // 1. Decay pairwise cooldowns
        if !world.critters[i].socialCooldowns.isEmpty {
            var nextCD: [Int: CGFloat] = [:]
            for (k, v) in world.critters[i].socialCooldowns where v - dt > 0 {
                nextCD[k] = v - dt
            }
            world.critters[i].socialCooldowns = nextCD
        }
        if world.critters[i].vaultCooldown > 0 {
            world.critters[i].vaultCooldown = max(0, world.critters[i].vaultCooldown - dt)
        }
        // 2. Continuous homeostatic drive dynamics
        let st = world.critters[i].state
        let isMoving = st == .walk || st == .leap || st == .climb || st == .vault
        let isResting = st == .sleep || st == .loaf || st == .lieDown || st == .aside
        let isCalm = st == .sit || st == .groom || st == .idle || st == .pant

        if isMoving {
            let drain: CGFloat = (world.critters[i].gait == .bound || world.critters[i].fleeing) ? 0.042 : 0.014
            world.critters[i].drives.energy = clamp(world.critters[i].drives.energy - drain * dt, 0, 1)
        } else if st == .sleep {
            world.critters[i].drives.energy = clamp(world.critters[i].drives.energy + 0.055 * dt, 0, 1)
        } else if isResting {
            world.critters[i].drives.energy = clamp(world.critters[i].drives.energy + 0.032 * dt, 0, 1)
        } else if isCalm {
            world.critters[i].drives.energy = clamp(world.critters[i].drives.energy + 0.010 * dt, 0, 1)
        }

        if st == .sniff || st == .headTilt {
            world.critters[i].drives.curiosity = clamp(world.critters[i].drives.curiosity - 0.14 * dt, 0, 1)
        } else if st != .sleep {
            world.critters[i].drives.curiosity = clamp(world.critters[i].drives.curiosity + (0.010 + 0.016 * p.explorePref) * dt, 0, 1)
        }

        let playingPaws = world.critters[i].encounter?.playingPaws == true
        if st == .greet || st == .playbow || st == .sitWag || playingPaws {
            world.critters[i].drives.sociability = clamp(world.critters[i].drives.sociability - 0.12 * dt, 0, 1)
        } else {
            world.critters[i].drives.sociability = clamp(world.critters[i].drives.sociability + (0.006 + 0.014 * p.socialPref) * dt, 0, 1)
        }

        if playingPaws || st == .playbow || st == .crouch || (st == .walk && world.critters[i].gait == .bound) {
            world.critters[i].drives.playfulness = clamp(world.critters[i].drives.playfulness - 0.11 * dt, 0, 1)
        } else if world.critters[i].drives.energy > 0.50 && st != .sleep {
            world.critters[i].drives.playfulness = clamp(world.critters[i].drives.playfulness + (0.008 + 0.016 * p.playPref) * dt, 0, 1)
        }

        world.critters[i].drives.alertness = clamp(
            world.critters[i].drives.alertness + (0.14 - world.critters[i].drives.alertness) * min(1, dt * 0.45),
            0, 1
        )

        // 3. Online Prediction-Error Curiosity (within local Umwelt)
        let critterSnapshot = world.critters[i]
        var peakPE: CGFloat = 0
        var peakLedgeId: String?

        for l in ledges {
            var belief = world.critters[i].beliefs[l.id] ?? PetLedgeBelief(
                warmth: warmth(of: l),
                chime: chime(of: l),
                occupancy: 0,
                familiarity: 0.10,
                predictionError: 0
            )
            if l.id == critterSnapshot.ledgeId {
                belief.familiarity = clamp(belief.familiarity + 0.045 * dt, 0, 1)
            } else {
                belief.familiarity = clamp(belief.familiarity - 0.015 * dt, 0, 1)
            }

            if canPerceiveLedge(critterSnapshot, l) {
                let obsW = warmth(of: l)
                let obsR = chime(of: l)
                let obsN = occupancy(in: world, on: l.id, excludeId: critterSnapshot.id)
                let pe = 0.55 * abs(obsR - belief.chime) + 0.25 * abs(obsW - belief.warmth) + 0.20 * abs(obsN - belief.occupancy)
                belief.predictionError = pe
                let alpha = min(1, dt * 0.55)
                belief.warmth += alpha * (obsW - belief.warmth)
                belief.chime += alpha * (obsR - belief.chime)
                belief.occupancy += alpha * (obsN - belief.occupancy)

                if !l.active && pe > peakPE {
                    peakPE = pe
                    peakLedgeId = l.id
                }
            } else {
                belief.predictionError *= max(0, 1 - dt * 1.2)
            }
            world.critters[i].beliefs[l.id] = belief
        }

        if peakPE > 0.22, let targetId = peakLedgeId, critterSnapshot.cursorResponse == nil, critterSnapshot.meal == nil,
           st != .sleep, st != .aside, !playingPaws, !world.critters[i].fleeing, world.critters[i].climb == nil, world.critters[i].leap == nil {
            let impulse = peakPE * (0.55 + p.explorePref * 0.55)
            world.critters[i].drives.curiosity = clamp(world.critters[i].drives.curiosity + impulse * dt * 2.2, 0, 1)
            world.critters[i].drives.alertness = clamp(world.critters[i].drives.alertness + peakPE * dt * 1.5, 0, 1)

            if peakPE > 0.34 && world.critters[i].curiosityTargetLedgeId != targetId {
                world.critters[i].curiosityTargetLedgeId = targetId
                world.curiositySpikes += 1
                if st == .idle || st == .sit || st == .loaf || st == .lieDown {
                    if let tl = ledge(for: targetId) {
                        world.critters[i].facing = (tl.x0 + tl.x1) * 0.5 >= world.critters[i].x ? 1 : -1
                        world.critters[i].emote = PetEmote(kind: .question, t: 0, dur: 0.9)
                        if world.critters[i].kind == .dog {
                            world.critters[i].state = .headTilt
                            world.critters[i].stateTimer = 0.85
                            if tl.status == .result && (targetId == world.critters[i].ledgeId || p.socialPref > 0.7) {
                                world.critters[i].routineQueue = [
                                    PetRoutineStep(state: .bark, dur: 0.85, intent: "chime_alert", emote: .note, emoteDur: 1.0, hopVz: -58),
                                    PetRoutineStep(state: .sitWag, dur: 1.5, intent: "watch_chime")
                                ]
                            }
                        } else {
                            world.critters[i].state = .sit
                            world.critters[i].stateTimer = 0.75
                        }
                    }
                }
            }
        }
    }

    // Entry locks onto the first awake pet that notices the toy. That pet and
    // toy persist across inactive panes; swapping requires holding steady on
    // another awake pet until the indicator ring completes.
    private func respondToPointer(_ world: inout WorkspaceWorld, dt: CGFloat) {
        guard let point = pointer, let id = pointerPane, let l = ledge(for: id), !showingKibbleJar else {
            toySwap = nil
            return
        }

        // If the locked pet vanished or went offstage, release the lock.
        if let lockedId = lockedPetId,
           !world.critters.contains(where: { $0.id == lockedId && !$0.isOffstage }) {
            lockedPetId = nil
            lockedToy = nil
        }

        let owner = world.critters.firstIndex { $0.cursorResponse != nil }

        // Bringing a toy between two nearby pets is an invitation to play
        // together, unless the user is already visibly holding to swap toys.
        if let owner, toySwap?.visible != true,
           shareToy(&world, owner: owner, on: l, point: point, dt: dt) {
            toySwap = nil
            return
        }

        // If we already have a locked pet, hold steady on a different awake pet
        // to swap toys and shift focus (skip while parked from a guided share).
        let parkedFromShare = owner.map { world.critters[$0].cursorResponse?.sharedAt != nil } ?? false
        if lockedPetId != nil && !parkedFromShare {
            if updateToySwap(&world, owner: owner, on: l, point: point, dt: dt) {
                return
            }
        } else {
            toySwap = nil
        }

        // Reconnect a locked pet whose cursorResponse was temporarily paused
        // (e.g., after finishing kibble or evacuating an active pane).
        if owner == nil, let lockedId = lockedPetId,
           let i = world.critters.firstIndex(where: { $0.id == lockedId }) {
            let c = world.critters[i]
            let onInactive = ledge(for: c.ledgeId)?.active == false
            if !c.isOffstage && c.meal == nil && !c.fleeing && onInactive &&
                c.state != .sleep && (!c.inTransit || c.cursorHop != nil) {
                let movedRecently = simClock - pointerMovedAt < 0.20
                let socializingNearBuddy = c.ledgeId == l.id && !movedRecently && (
                    c.encounter != nil || world.critters.contains { other in
                        other.id != c.id && other.ledgeId == c.ledgeId && !other.isOffstage &&
                        other.state != .sleep && abs(other.x - c.x) <= 135 &&
                        (other.meal != nil || canGreet(c, other))
                    }
                )
                if !socializingNearBuddy {
                    if c.encounter != nil { releasePartner(of: c, in: &world) }
                    lockToPet(&world, index: i, on: l, point: point, startledNotice: false, dt: dt)
                    return
                }
            }
            return
        }

        if let owner {
            updateCursorResponse(&world, index: owner, on: l, point: point, dt: dt)
            return
        }

        // No pet is locked yet: find the closest awake pet on this pane.
        // Never wake a sleeper, pull someone off a divider, or steal a diner.
        var closest: Int?
        var distance = CGFloat.infinity
        for i in world.critters.indices {
            let c = world.critters[i]
            guard c.ledgeId == id, !c.isOffstage, c.meal == nil,
                  !c.inTransit || c.cursorHop != nil, c.state != .sleep else { continue }
            let d = c.distanceToFace(from: point)
            if d < distance { closest = i; distance = d }
        }
        guard let i = closest else { return }
        let direct = distance <= PetCursorResponse.attentionRadius
        // A fast pass through the top of a tall terminal gets a two-tick debounce.
        guard direct || simClock - pointerEnteredAt >= 0.04 else { return }
        // Picking up the toy during a guided pair keeps the game intact.
        if world.critters[i].encounter?.guided == true {
            lockedPetId = world.critters[i].id
            lockedToy = world.critters[i].kind == .cat ? .feather : .ball
            world.critters[i].cursorResponse = PetCursorResponse(
                follows: true, elapsed: PetCursorResponse.perkDuration, firstPoint: point, sharedAt: point, greeted: true
            )
            return
        }
        lockToPet(&world, index: i, on: l, point: point, startledNotice: true, dt: dt)
    }

    private func lockToPet(_ world: inout WorkspaceWorld, index i: Int, on l: PetLedge,
                           point: CGPoint, startledNotice: Bool, dt: CGFloat) {
        var c = world.critters[i]
        releasePartner(of: c, in: &world)
        let resting = c.state == .loaf || c.state == .lieDown
        let follows: Bool
        if startledNotice {
            let playful = 0.30 + 0.55 * c.breed.personality.playPref + 0.38 * (c.energy - 0.5)
            follows = c.cursorHop != nil || (!resting && c.energy > 0.42 && rng.nextUnit() < playful)
        } else {
            follows = c.ledgeId != l.id || (!resting && c.energy > 0.35)
        }
        if c.cursorHop == nil {
            stopTravel(&c)
            if !resting || !startledNotice {
                c.state = c.kind == .cat ? .sit : .headTilt
                c.stateTimer = 0.7
            }
            c.facing = point.x >= c.x ? 1 : -1
            c.squash = startledNotice ? -0.30 : -0.22
        }
        if startledNotice {
            c.cursorResponse = PetCursorResponse(follows: follows, firstPoint: point)
            c.emote = PetEmote(kind: .notice, t: 0, dur: 0.52)
        } else {
            c.cursorResponse = PetCursorResponse(
                follows: follows,
                elapsed: PetCursorResponse.perkDuration,
                firstPoint: point,
                lastPlay: c.ledgeId == l.id ? point : nil,
                greeted: true
            )
        }
        c.intent = follows ? "follow_cursor" : "watch_cursor"
        lockedPetId = c.id
        lockedToy = c.kind == .cat ? .feather : .ball
        world.critters[i] = c
        updateCursorResponse(&world, index: i, on: l, point: point, dt: dt)
    }

    private func updateToySwap(_ world: inout WorkspaceWorld, owner: Int?, on l: PetLedge,
                               point: CGPoint, dt: CGFloat) -> Bool {
        let ownerDist: CGFloat = {
            guard let owner, world.critters[owner].ledgeId == l.id else { return .infinity }
            return world.critters[owner].distanceToBody(from: point)
        }()
        // Find the closest eligible *other* awake pet under the pointer on this pane.
        var candidate: Int?
        var bestDist = CGFloat.infinity
        for i in world.critters.indices {
            let c = world.critters[i]
            guard c.id != lockedPetId, c.ledgeId == l.id, !c.isOffstage, !c.inTransit,
                  !c.fleeing, c.meal == nil, c.state != .sleep, c.encounter?.guided != true else { continue }
            let d = c.distanceToBody(from: point)
            guard d <= PetToySwap.holdRadius else { continue }
            if d + 6 < ownerDist && d < bestDist {
                candidate = i
                bestDist = d
            }
        }
        guard let targetIdx = candidate else {
            toySwap = nil
            return false
        }
        let targetId = world.critters[targetIdx].id
        if var swap = toySwap, swap.targetId == targetId {
            if hypot(point.x - swap.anchor.x, point.y - swap.anchor.y) > PetToySwap.moveTolerance {
                toySwap = PetToySwap(targetId: targetId, anchor: point, elapsed: 0)
                return false
            }
            swap.elapsed += dt
            if swap.visible {
                // Target pet perks up and faces the pointer while holding.
                let dir: CGFloat = point.x >= world.critters[targetIdx].x ? 1 : -1
                world.critters[targetIdx].facing = dir
                if world.critters[targetIdx].state == .walk && world.critters[targetIdx].activeLink == nil {
                    world.critters[targetIdx].vx = 0
                    world.critters[targetIdx].targetX = nil
                    world.critters[targetIdx].state = world.critters[targetIdx].kind == .cat ? .sit : .headTilt
                    world.critters[targetIdx].stateTimer = 0.7
                }
                world.critters[targetIdx].squash = -0.14 * sin(swap.progress * .pi)
            }
            if swap.elapsed >= PetToySwap.duration {
                toySwap = nil
                if let owner {
                    endCursorResponse(&world.critters[owner])
                }
                let kind: PetVfx.Kind = world.critters[targetIdx].kind == .cat ? .sparkleCat : .sparkleDog
                let dirs: [(CGFloat, CGFloat)] = [
                    (0, -1), (0.866, -0.5), (0.866, 0.5), (0, 1), (-0.866, 0.5), (-0.866, -0.5)
                ]
                for (dx, dy) in dirs {
                    world.vfx.append(PetVfx(
                        kind: kind,
                        x: point.x + dx * 6,
                        y: point.y + dy * 6,
                        vx: dx * 48,
                        vy: dy * 48,
                        t: 0, dur: 0.36, size: 3
                    ))
                }
                lockToPet(&world, index: targetIdx, on: l, point: point, startledNotice: false, dt: dt)
                world.critters[targetIdx].emote = PetEmote(kind: .notice, t: 0, dur: 0.48)
                world.critters[targetIdx].squash = -0.30
                world.critters[targetIdx].cursorResponse?.follows = true
                world.critters[targetIdx].cursorResponse?.lastPlay = nil
                world.critters[targetIdx].intent = "follow_cursor"
                return true
            }
            toySwap = swap
            return false
        } else {
            toySwap = PetToySwap(targetId: targetId, anchor: point, elapsed: 0)
            return false
        }
    }

    private func settleCursorPet(_ c: inout PetCritter) {
        c.state = .idle
        c.stateTimer = 0.7
        c.leap = nil
        c.climb = nil
        c.activeLink = nil
        c.path = []
        c.targetX = nil
        c.walkStallTime = 0
        c.turnTimer = 0
        c.vx = 0
        c.gait = .stroll
        if c.cursorResponse == nil { c.intent = "idle" }
    }

    private func endCursorResponse(_ c: inout PetCritter) {
        c.cursorResponse = nil
        // Once the pets have agreed to play they can finish without the toy.
        if c.encounter != nil { return }
        c.emote = nil
        // Cancel a wind-up or walk. Once airborne or climbing, finish the crossing.
        if c.state == .walk || c.cursorHop?.phase == .coil { settleCursorPet(&c) }
        c.intent = c.state.rawValue
    }

    private func updateCursorResponse(_ world: inout WorkspaceWorld, index i: Int, on l: PetLedge, point: CGPoint, dt: CGFloat) {
        var c = world.critters[i]
        guard var response = c.cursorResponse else { return }
        response.elapsed += dt
        response.turnDelay = max(0, response.turnDelay - dt)
        response.chaseTime = max(0, response.chaseTime - dt)
        if toyMotion.takeJiggle(at: simClock) {
            // A small shake can coax even a lounging watcher into play.
            // Buffer one response, never redirect an airborne pet.
            response.follows = true
            response.chaseTime = 0.9
            response.recovery = min(response.recovery, 0.10)
            response.lastPlay = nil
            if c.state == .loaf || c.state == .lieDown { settleCursorPet(&c) }
            c.intent = "follow_cursor"
        }
        defer {
            c.cursorResponse = response
            world.critters[i] = c
        }
        if let hop = c.cursorHop {
            // Check the live pointer against the outstretched paw. The toy
            // can move out of reach after takeoff, in which case it's a miss.
            if hop.phase == .air && !response.greeted &&
                hypot(point.x - (c.x + 28 * c.facing), point.y - (c.y - 8)) < 16 {
                response.greeted = true
                c.emote = PetEmote(kind: .heart, t: 0, dur: 0.72)
            }
            return
        }
        // Finish an active cross-pane climb, leap, or seam crossing.
        if c.inTransit { return }

        // Cross-pane following: when the toy moves to another inactive pane,
        // the locked pet follows across seams, drops, leaps, and divider climbs.
        if c.ledgeId != l.id {
            response.follows = true
            response.pawTime = 0
            response.sharedAt = nil
            c.intent = "follow_cursor"
            if c.state == .loaf || c.state == .lieDown {
                c.state = .idle
                c.stateTimer = 0.7
                c.vx = 0
            }
            guard response.elapsed >= PetCursorResponse.perkDuration else { return }
            let currentDest = c.path.last?.to ?? c.activeLink?.to
            if currentDest == l.id, let link = c.activeLink {
                c.targetX = link.fromX
                c.state = .walk
                c.gait = .bound
                return
            }
            c.activeLink = nil
            c.path = []
            let path = findPath(breed: c.breed, startLedgeId: c.ledgeId, maxCrossings: 8, canCross: { previous, link in
                var walker = c
                if let previous {
                    walker.x = previous.toX
                    walker.y = previous.toY
                }
                return reachableX(world, for: walker, toward: link.fromX) == link.fromX &&
                    crossingIsClear(link, for: c, in: world)
            }, isTarget: { $0 == l.id })
            if let path, let first = path.first {
                c.activeLink = first
                c.path = Array(path.dropFirst())
                c.targetX = first.fromX
                c.state = .walk
                c.gait = .bound
                return
            }
            // If this breed cannot physically reach that shelf (e.g. a dog below
            // a high wall), trot to the closest edge and watch the toy eagerly.
            if let own = ledge(for: c.ledgeId) {
                let edge = clamp(point.x, own.x0, own.x1)
                let goal = reachableX(world, for: c, toward: edge, space: Self.bodySpacing + 6)
                if abs(goal - c.x) > 4 {
                    c.targetX = goal
                    c.state = .walk
                    c.gait = .trot
                } else {
                    if c.state == .walk { settleCursorPet(&c) }
                    let dir: CGFloat = point.x >= c.x ? 1 : -1
                    if abs(point.x - c.x) > 8 { c.facing = dir }
                    if c.kind == .dog && c.state == .idle { c.state = .headTilt }
                    else if c.kind == .cat && c.state == .idle { c.state = .sit }
                }
            }
            return
        }

        // Back on the same pane as the pointer: cancel any leftover outbound link.
        if c.activeLink != nil {
            c.activeLink = nil
            c.path = []
        }

        response.recovery = max(0, response.recovery - dt)
        let dx = point.x - c.x
        let dir: CGFloat = dx >= 0 ? 1 : -1
        let above = l.y - point.y
        // Deliberately moving a reachable toy invites a watcher to play.
        // It needn't cross the pet's nose. Lounging pets keep watching.
        if !response.follows, c.state != .loaf, c.state != .lieDown,
           let first = response.firstPoint, hypot(first.x - point.x, first.y - point.y) >= 14,
           above <= c.breed.maxStepUp + 32, abs(dx) <= c.breed.maxJumpGap {
            response.follows = true
            c.intent = "follow_cursor"
        }
        if abs(dx) > 12 && response.turnDelay == 0 && dir != c.facing {
            c.facing = dir
            response.turnDelay = 0.16
        }
        guard response.elapsed >= PetCursorResponse.perkDuration else { return }

        // Wait for a deliberate movement before playing with the toy again.
        if let last = response.lastPlay, hypot(point.x - last.x, point.y - last.y) >= 18 {
            response.lastPlay = nil
        }
        response.pawTime = max(0, response.pawTime - dt)
        if response.pawTime > 0 { return }
        let chasing = response.chaseTime > 0
        let ready = response.recovery == 0 && response.lastPlay == nil
        let withinReach = abs(dx) <= 36 && above <= 60
        // A shake invites a pounce, even up close. For a low toy or a
        // blocked landing, bat at it immediately from the ground.
        if ready, response.follows, !withinReach || (chasing && above >= 21),
           let hop = cursorHop(for: c, toward: point, on: l, in: world, chasing: chasing) {
            c.state = .leap
            c.facing = dir
            c.vx = 0
            c.turnTimer = 0
            c.targetX = nil
            c.leap = hop
            response.chaseTime = 0
            response.lastPlay = point
            response.recovery = 0.38
            response.greeted = false
            return
        }
        if ready, withinReach, c.state != .loaf, c.state != .lieDown {
            if c.state == .walk { settleCursorPet(&c) }
            c.facing = dir
            response.pawTime = 0.36
            response.chaseTime = 0
            response.lastPlay = point
            response.greeted = false
            return
        }

        if !response.greeted && c.emote == nil && abs(dx) < 38 && above <= 58 {
            response.greeted = true
            c.emote = PetEmote(kind: .heart, t: 0, dur: 0.72)
        }

        let target = clamp(point.x - dir * 24, l.x0, l.x1)
        let goal = reachableX(world, for: c, toward: target, space: Self.bodySpacing + 6)
        if response.follows && abs(dx) > (c.state == .walk ? 26 : 39) && abs(goal - c.x) > 2 {
            c.targetX = goal
            c.state = .walk
            c.gait = chasing || abs(dx) > 125 ? .bound : .trot
        } else {
            if c.state == .walk { settleCursorPet(&c) }
            if c.kind == .dog && c.state == .idle { c.state = .headTilt }
        }
    }

    // Reserve the takeoff, the apex and the landing, including in narrow
    // stacked panes. Other walkers and crossings see the same reservation.
    private func cursorHopArea(_ hop: PetLeapMotion) -> CGRect {
        let rise = hop.g * hop.airDur * hop.airDur / 8
        return CGRect(x: min(hop.fromX, hop.toX), y: hop.fromY - rise,
                      width: abs(hop.toX - hop.fromX), height: rise)
    }

    private func cursorHop(for c: PetCritter, toward point: CGPoint, on l: PetLedge,
                           in world: WorkspaceWorld, chasing: Bool) -> PetLeapMotion? {
        let dx = point.x - c.x
        let headroom = min(c.breed.maxStepUp, l.y - l.surface.minY - Self.bodyHeight)
        // Run underneath an out-of-reach toy, then spring up a little.
        // The cursor never increases a breed's jump envelope.
        var above = l.y - point.y
        if chasing && abs(dx) <= 40 && above > headroom + 32 { above = 54 }
        guard headroom >= 12, above <= headroom + 32, abs(dx) <= c.breed.maxJumpGap,
              c.x >= l.x0, c.x <= l.x1, c.hopZ == 0, c.hopVz == 0 else { return nil }

        // In sprint_a the outstretched paws reach about 28 points forward
        // and 8 above the baseline. Solve the arc at the instant they pass
        // the pointer, then keep the landing fixed even if it moves away.
        let x = clamp(point.x - clamp(dx * 0.5, -6, 6), l.x0, l.x1)
        let distance = abs(x - c.x)
        let reach = clamp((abs(dx) - 28) / max(distance, 1), 0.50, 0.85)
        let rise = min(headroom, max(15 + distance * 0.12, (above - 8) / (4 * reach * (1 - reach))))
        let duration = max(sqrt(8 * rise / 1100), distance / (2 * c.breed.sprintSpeed))
        let hop = PetLeapMotion(
            kind: .leap, phase: .coil, t: 0,
            coilDur: c.kind == .cat ? 0.11 : 0.09, airDur: duration, landDur: 0.09,
            fromX: c.x, fromY: l.y, toX: x, toY: l.y,
            vx: (x - c.x) / duration, vy0: -4 * rise / duration, g: 8 * rise / (duration * duration),
            wiggle: c.kind == .cat
        )
        return pathIsClear(cursorHopArea(hop), for: c, in: world) ? hop : nil
    }

    // MARK: - Feeding

    private struct DinnerRoute {
        static let crossingCost: CGFloat = 70
        let index: Int
        let meal: PetMeal
        let path: [PetLink]
        let distance: CGFloat
        let nose: CGFloat
    }

    // A larger pile attracts visitors further along the connected shelves.
    // Check the walks between crossings as well as each flight or climb.
    private func routeToFood(_ food: PetKibble, on l: PetLedge, in world: WorkspaceWorld,
                             facing: CGFloat? = nil, alongside friend: DinnerRoute? = nil,
                             scatter: CGFloat) -> DinnerRoute? {
        // Two crossings at first, up to six with a full jar on this shelf.
        let reach = 2 + 4 * world.pieces(on: l.id) / PetKibble.capacity
        var best: DinnerRoute?
        for (i, c) in world.critters.enumerated() {
            guard i != friend?.index, !c.isOffstage, !c.inTransit, !c.fleeing, c.state != .sleep,
                  c.meal == nil, c.cursorResponse == nil, ledge(for: c.ledgeId)?.active == false else { continue }
            func canCross(_ previous: PetLink?, _ link: PetLink) -> Bool {
                var walker = c
                if let previous {
                    walker.x = previous.toX
                    walker.y = previous.toY
                }
                return reachableX(world, for: walker, toward: link.fromX) == link.fromX &&
                    crossingIsClear(link, for: c, in: world)
            }
            func consider(_ path: [PetLink]) {
                var arrival = c
                var travel: CGFloat = 0
                for link in path {
                    travel += abs(link.fromX - arrival.x) + link.dist + DinnerRoute.crossingCost
                    arrival.x = link.toX
                    arrival.y = link.toY
                }
                let x = food.landing.x
                if let facing, (x - arrival.x) * facing < 0 { return }
                for dir: CGFloat in [1, -1] where facing == nil || facing == dir {
                    let ideal = x - dir * c.breed.noseReach
                    let spot = reachableX(world, for: arrival, toward: clamp(ideal, l.x0, l.x1))
                    let error = abs(spot - ideal)
                    guard error <= scatter else { continue }
                    // A pet just across a seam can have its back against a
                    // neighbor. Keep its nose on the same side as the food.
                    let nose = spot + dir * c.breed.noseReach
                    if l.rawX1 - l.rawX0 >= 60 && (nose < l.rawX0 + 5 || nose > l.rawX1 - 5) { continue }
                    // A last piece can sit between two pets that cannot step
                    // any closer. Only a local pet can paw it within reach.
                    if food.age >= food.landedAt, error > PetKibble.biteReach {
                        guard path.isEmpty, abs(c.x - spot) <= 32, !world.kibble.contains(where: {
                            $0.id != food.id && $0.ledgeId == l.id && $0.remaining > 0 && abs($0.landing.x - nose) < 12
                        }) else { continue }
                    }
                    // A shorter drop may land in the other diner's seat.
                    // Check both approaches before committing to a shared meal.
                    let here = CGRect(x: spot, y: l.y, width: 0, height: 0)
                    if world.critters.contains(where: { other in
                        guard let seat = other.meal else { return false }
                        return abs(spot - seat.spot) < Self.bodySpacing &&
                            world.kibble.contains { $0.id == seat.foodID && $0.ledgeId == l.id }
                    }) { continue }
                    if let friend {
                        let there = CGRect(x: friend.meal.spot, y: l.y, width: 0, height: 0)
                        if tooClose(here, there) { continue }
                        if path.contains(where: { tooClose(crossingArea($0), there) }) { continue }
                        if friend.path.contains(where: { tooClose(crossingArea($0), here) }) { continue }
                    }
                    let distance = abs(spot - arrival.x) + travel + error * 4
                    if distance >= (best?.distance ?? .infinity) { continue }
                    let meal = PetMeal(foodID: food.id, spot: spot, facing: dir)
                    best = DinnerRoute(index: i, meal: meal, path: path, distance: distance, nose: nose)
                }
            }
            if c.ledgeId == l.id {
                consider([])
            } else {
                // Check both approaches to a stacked pane before choosing a side.
                for link in links where link.from == c.ledgeId && link.to == l.id &&
                    canUseLink(c.breed, link) && canCross(nil, link) {
                    consider([link])
                }
                if best?.index != i, (best?.distance ?? .infinity) > 2 * DinnerRoute.crossingCost,
                   let path = findPath(breed: c.breed, startLedgeId: c.ledgeId, maxCrossings: reach,
                                       canCross: canCross, isTarget: { $0 == l.id }), path.count > 1 {
                    consider(path)
                }
            }
        }
        return best
    }

    // Preview a shake in the playground without moving a pet or spending food.
    func piecesForShake(at point: CGPoint) -> Int {
        guard let l = ledges.first(where: { !$0.active && $0.surface.contains(point) }),
              var world = worlds[currentWorkspaceKey], world.availablePieces > 0 else { return 0 }
        return planKibble(at: point, on: l, in: &world).reduce(0) { $0 + $1.food.remaining }
    }

    private func dropKibble(at point: CGPoint, on l: PetLedge) {
        guard var world = worlds[currentWorkspaceKey], !l.active else { return }
        toySwap = nil
        kibbleJarUntil = simClock + Self.kibbleJarDuration
        guard world.availablePieces > 0 else {
            // An empty jar still rattles. Let the loose pieces jump in place
            // without taking a meal away from a pet already on its way.
            emptyShakeUntil = simClock + 0.38
            for i in world.kibble.indices where world.kibble[i].ledgeId == l.id {
                if world.kibble[i].age >= world.kibble[i].landedAt {
                    world.kibble[i].bouncedAt = world.kibble[i].age
                }
                world.kibble[i].retryAt = 0
            }
            worlds[currentWorkspaceKey] = world
            return
        }
        emptyShakeUntil = 0
        let servings = planKibble(at: point, on: l, in: &world)
        for serving in servings {
            world.kibble.append(serving.food)
            if let route = serving.route { fetchFood(route, in: &world) }
        }
        // Remember a toy to return to once the jar puts itself away.
        if lockedPetId == nil {
            let fallback: PetCritter? = servings.compactMap { $0.route }.first.map { world.critters[$0.index] }
                ?? world.critters.filter { $0.ledgeId == l.id && !$0.isOffstage && $0.state != .sleep }
                    .min { $0.distanceToFace(from: point) < $1.distanceToFace(from: point) }
                ?? world.critters.first { !$0.isOffstage && $0.state != .sleep }
            if let pet = fallback {
                lockedPetId = pet.id
                lockedToy = pet.kind == .cat ? .feather : .ball
            }
        }
        world.nextFoodID += servings.count
        worlds[currentWorkspaceKey] = world
    }

    private func planKibble(at point: CGPoint, on l: PetLedge, in world: inout WorkspaceWorld)
        -> [(food: PetKibble, route: DinnerRoute?)] {
        if let i = world.critters.firstIndex(where: { $0.cursorResponse != nil }) {
            endCursorResponse(&world.critters[i])
        }
        // Scatter repeat shakes to the nearest open spot instead of drawing
        // each new portion directly on top of the last one.
        let piles = world.kibble.filter { $0.ledgeId == l.id && $0.remaining > 0 }
        let aim = clamp(point.x, l.rawX0 + 12, l.rawX1 - 12)
        let spots = [aim] + piles.flatMap { [$0.landing.x - 16, $0.landing.x + 16] }
        let x = spots.filter { candidate in
            candidate >= l.rawX0 + 12 && candidate <= l.rawX1 - 12 &&
                !piles.contains { abs($0.landing.x - candidate) < 15 }
        }.min { abs($0 - aim) < abs($1 - aim) } ?? aim
        let id = world.nextFoodID
        let available = world.availablePieces
        let single = min(available, PetKibble.servingSize)
        func portion(_ id: Int, _ x: CGFloat, pieces: Int? = nil, sharedWith: Int? = nil) -> PetKibble {
            PetKibble(id: id, ledgeId: l.id, origin: point, landing: CGPoint(x: x, y: l.y),
                      sharedWith: sharedWith, initialPieces: pieces ?? single)
        }
        // Pets that just touched paws may already be at minimum spacing.
        // Let both portions roll to the nearest safe snouts in that case.
        if available > PetKibble.servingSize, !piles.contains(where: { abs($0.landing.x - x) < 31 }),
           x - l.x0 >= 40, l.x1 - x >= 40,
           let a = routeToFood(portion(id, x - 16), on: l, in: world, facing: 1, scatter: 14),
           let b = routeToFood(portion(id + 1, x + 16), on: l, in: world, facing: -1, alongside: a, scatter: 14),
           !piles.contains(where: { abs($0.landing.x - a.nose) < 15 || abs($0.landing.x - b.nose) < 15 }) {
            // A partially refilled jar can split four or five pieces between friends.
            let total = min(available, 2 * PetKibble.servingSize)
            return [(portion(id, a.nose, pieces: (total + 1) / 2, sharedWith: id + 1), a),
                    (portion(id + 1, b.nose, pieces: total / 2, sharedWith: id), b)]
        }
        // On a packed shelf the pointer may be directly above a pet
        // without room to back up. Let the pieces roll to its nose.
        let food = portion(id, x)
        if let route = routeToFood(food, on: l, in: world, scatter: 32),
           !piles.contains(where: { abs($0.landing.x - route.nose) < 15 }) {
            return [(portion(id, clamp(route.nose, l.rawX0 + 10, l.rawX1 - 10)), route)]
        }
        return [(food, nil)]
    }

    private func fetchFood(_ route: DinnerRoute, in world: inout WorkspaceWorld) {
        let i = route.index
        var c = world.critters[i]
        releasePartner(of: c, in: &world)
        stopTravel(&c)
        c.meal = route.meal
        c.activeLink = route.path.first
        c.path = Array(route.path.dropFirst())
        c.targetX = route.path.first?.fromX ?? route.meal.spot
        c.state = .walk
        c.gait = route.distance > 85 ? .bound : .trot
        c.intent = "fetch_kibble"
        c.emote = PetEmote(kind: .notice, t: 0, dur: 0.42)
        world.critters[i] = c
    }

    private func clearKibble(_ world: inout WorkspaceWorld, id: Int) {
        world.kibble.removeAll { $0.id == id }
        guard let i = world.critters.firstIndex(where: { $0.meal?.foodID == id }) else { return }
        world.critters[i].meal = nil
        world.critters[i].path = []
        // Finish a committed hop or climb even if the food disappears.
        guard !world.critters[i].inTransit else { return }
        stopTravel(&world.critters[i])
        world.critters[i].state = .idle
        world.critters[i].stateTimer = 0.6
        world.critters[i].intent = "idle"
    }

    private func updateKibble(_ world: inout WorkspaceWorld, dt: CGFloat) {
        for i in world.kibble.indices.reversed() {
            world.kibble[i].age += dt
            let food = world.kibble[i]
            let diner = world.critters.first { $0.meal?.foodID == food.id }
            // Don't fade a meal mid-bite or while its owner is still
            // approaching across a long ledge. Abandoned portions expire.
            if let diner, food.remaining > 0,
               diner.state == .eat || diner.inTransit || abs(diner.vx) > 1 {
                world.kibble[i].expiresAt = max(food.expiresAt, food.age + PetKibble.eatDuration + 0.6)
                continue
            }
            if food.age >= food.expiresAt {
                clearKibble(&world, id: food.id)
                continue
            }
            // A previously blocked path might open or a pouncing pet land.
            guard diner == nil, food.age >= food.retryAt, food.remaining > 0,
                  let l = ledge(for: food.ledgeId) else { continue }
            let urgency = world.dinnerUrgency(on: l.id)
            world.kibble[i].retryAt = food.age + 0.25 - urgency * 0.16
            let reach: CGFloat = food.age >= food.landedAt + 0.6 ? 22 : PetKibble.biteReach
            if let route = routeToFood(food, on: l, in: world, scatter: reach) { fetchFood(route, in: &world) }
        }
    }

    private func eatKibble(_ world: inout WorkspaceWorld, index i: Int, dt: CGFloat) {
        guard let meal = world.critters[i].meal,
              let k = world.kibble.firstIndex(where: { $0.id == meal.foodID }) else { return }
        world.critters[i].stateTimer -= dt
        let elapsed = PetKibble.eatDuration - world.critters[i].stateTimer
        let count = world.kibble[k].remaining
        if count > 0, elapsed >= CGFloat(world.kibble[k].eaten + 1) * PetKibble.biteInterval {
            let point = world.kibble[k].landing
            world.kibble[k].eaten += 1
            world.critters[i].squash = 0.32
            world.critters[i].energy = min(1, world.critters[i].energy + 0.035)
            for side: CGFloat in [-1, 1] {
                world.vfx.append(PetVfx(kind: .crumb, x: point.x, y: point.y - 5,
                                        vx: side * 26, vy: side < 0 ? -31 : -24, t: 0, dur: 0.23, size: 2))
            }
            if count == 1 {
                // Finish a small serving as soon as the last bite is swallowed.
                world.critters[i].stateTimer = min(world.critters[i].stateTimer, 0.55)
                world.critters[i].emote = PetEmote(kind: .heart, t: 0, dur: 0.95)
                // Give a lone diner time to reach the next portion.
                let id = world.kibble[k].ledgeId
                for j in world.kibble.indices where world.kibble[j].ledgeId == id && world.kibble[j].remaining > 0 {
                    let until = world.kibble[j].age + PetKibble.eatDuration + 3
                    world.kibble[j].expiresAt = max(world.kibble[j].expiresAt, until)
                }
            }
        }
        if world.critters[i].stateTimer <= 0 {
            // The first diner can finish while a friend is still climbing.
            // Keep the approach clear until the other diner takes a bite.
            if let other = world.kibble[k].sharedWith,
               world.kibble.contains(where: { $0.id == other && $0.eaten == 0 }),
               world.critters.contains(where: { $0.meal?.foodID == other }) { return }
            clearKibble(&world, id: meal.foodID)
            // Offer leftovers to the newly free diner on the next tick, before
            // a stationary toy can recapture its attention between searches.
            for j in world.kibble.indices where world.kibble[j].ledgeId == world.critters[i].ledgeId {
                world.kibble[j].retryAt = 0
            }
            world.critters[i].drives.energy = min(1, world.critters[i].drives.energy + 0.14)
            world.critters[i].drives.sociability = min(1, world.critters[i].drives.sociability + 0.34)
            world.critters[i].drives.playfulness = min(1, world.critters[i].drives.playfulness + 0.30)
            world.critters[i].state = world.critters[i].kind == .dog ? .sitWag : .sit
            // A shared meal leaves pets energized and attentive to nearby friends.
            let me = world.critters[i]
            if let neighbor = world.critters.filter({
                $0.id != me.id && $0.ledgeId == me.ledgeId && !$0.isOffstage &&
                $0.state != .sleep && abs($0.x - me.x) <= 160
            }).min(by: { abs($0.x - me.x) < abs($1.x - me.x) }) {
                world.critters[i].facing = neighbor.x >= me.x ? 1 : -1
                world.critters[i].stateTimer = neighbor.meal != nil ? rng.range(1.4, 2.2) : rng.range(0.45, 0.85)
                world.critters[i].intent = "post_meal_social"
            } else {
                world.critters[i].stateTimer = 0.6
                // Hand the toy back quietly if this is the locked pet and no buddy is nearby.
                if let point = pointer, pointerPane == me.ledgeId, lockedPetId == me.id, !showingKibbleJar,
                   !world.kibble.contains(where: { $0.ledgeId == pointerPane }) {
                    world.critters[i].cursorResponse = PetCursorResponse(
                        follows: false, elapsed: 1, firstPoint: point, lastPlay: point, greeted: true
                    )
                    world.critters[i].intent = "watch_cursor"
                }
            }
        }
    }

    // MARK: - Layer 4: Joint Pairwise Encounter Negotiator

    // A pair can meet on one shelf or reach over a level divider. Neither
    // pet changes panes. Other shelves, even very close ones, stay separate.
    private func meetingPoint(_ a: PetCritter, _ b: PetCritter) -> CGFloat? {
        guard let left = ledge(for: a.ledgeId), let right = ledge(for: b.ledgeId),
              !left.active, !right.active, left.y == right.y else { return nil }
        if left.id == right.id { return (a.x + b.x) / 2 }
        return links.first { $0.kind == .seam && $0.from == left.id && $0.to == right.id }?.seamX
    }

    private func shareToy(_ world: inout WorkspaceWorld, owner i: Int, on l: PetLedge, point: CGPoint, dt: CGFloat) -> Bool {
        let a = world.critters[i]
        guard var response = a.cursorResponse else { return false }
        if let last = response.sharedAt {
            // Keep the original cursor through both taps. A parked pointer
            // cannot restart the game or surprise the second pet afterwards.
            if let pair = a.encounter,
               let friend = world.critters.first(where: { $0.id == pair.partnerId }) {
                if point.x >= min(a.x, friend.x) - 36, point.x <= max(a.x, friend.x) + 36,
                   l.y - point.y <= 160 {
                    world.critters[i].cursorResponse?.sharedAt = point
                    world.critters[i].cursorResponse?.elapsed += dt
                    return true
                }
                releasePartner(of: a, in: &world)
                endPawPlay(&world.critters[i])
            } else if hypot(point.x - last.x, point.y - last.y) < 18, !toyMotion.takeJiggle(at: simClock) {
                world.critters[i].cursorResponse?.elapsed += dt
                return true
            }
            response.sharedAt = nil
            response.firstPoint = last
            response.follows = true
            response.lastPlay = nil
            response.greeted = false
            world.critters[i].cursorResponse = response
            if hypot(point.x - last.x, point.y - last.y) >= 18 { return false }
        }
        guard response.elapsed >= 0.06, let first = response.firstPoint,
              let aLedge = ledge(for: a.ledgeId),
              aLedge.y - point.y <= max(86, a.breed.maxStepUp + 32),
              !a.fleeing, a.hopZ == 0, a.hopVz == 0 else { return false }
        let x = a.cursorHop?.toX ?? a.x
        for j in world.critters.indices where i != j {
            let b = world.critters[j]
            let gap = abs(b.x - x), dir: CGFloat = b.x > x ? 1 : -1
            guard !b.isOffstage, b.state != .sleep, !b.inTransit,
                  !b.fleeing, b.meal == nil, b.encounter == nil, b.hopZ == 0, b.hopVz == 0,
                  let middle = meetingPoint(a, b),
                  a.ledgeId == l.id || b.ledgeId == l.id,
                  !world.kibble.contains(where: { $0.ledgeId == b.ledgeId }) else { continue }
            let toward = (point.x - x) * dir
            let chasing = (a.state == .walk && ((a.targetX ?? a.x) - a.x) * dir > 0) ||
                ((a.cursorHop?.vx ?? 0) * dir > 0) ||
                (toward > 36 && (response.recovery > 0 || response.pawTime > 0))
            // Keep direct holds on b's face/body/far side free for hold-to-swap.
            let pulled = ((point.x - first.x) * dir >= 14 || chasing) && toward >= 0 &&
                gap - toward >= 16 && gap - toward <= 86
            let between = toward > 20 && gap - toward > 20 && abs(point.x - middle) <= 14 &&
                aLedge.y - point.y <= 86 && (!response.greeted || response.follows)
            guard pulled || between else { continue }
            let nearest = b.x - dir * Self.bodySpacing
            guard reachableX(world, for: a, toward: nearest) == nearest else { continue }
            if gap > 2 * Self.bodySpacing {
                // A fast toy reaches the second pet before its follower.
                // Let the chase catch up while the toy stays between them.
                guard response.follows, chasing,
                      gap - toward > 10, a.ledgeId == b.ledgeId else { continue }
                world.critters[i].cursorResponse?.chaseTime = 0.2
                updateCursorResponse(&world, index: i, on: l, point: point, dt: dt)
                return true
            }
            // Keep a quick drag through the initial surprise beat from
            // switching owners just before the pets have a chance to meet.
            if response.elapsed < PetCursorResponse.perkDuration {
                world.critters[i].cursorResponse?.elapsed += dt
                return true
            }
            // A pounce owns its landing. Keep the toy until all four feet
            // are down, then check the actual positions again.
            if a.cursorHop != nil { return true }
            startDyadicSocial(&world, i, j, aToBDir: dir, toyMeeting: middle)
            response.sharedAt = point
            response.pawTime = 0
            response.chaseTime = 0
            response.greeted = true
            toyMotion = PetToyMotion()
            world.critters[i].cursorResponse = response
            return true
        }
        return false
    }

    private func tickEncounters(_ world: inout WorkspaceWorld, dt: CGFloat) {
        for i in world.critters.indices {
            guard var enc = world.critters[i].encounter else { continue }
            if enc.playingPaws {
                let c = world.critters[i]
                guard let partner = world.critters.first(where: { $0.id == enc.partnerId }),
                      partner.encounter?.partnerId == c.id, partner.encounter?.playingPaws == true,
                      meetingPoint(c, partner) != nil, !c.fleeing, !partner.fleeing,
                      (c.state == .walk || c.state == .sit), (partner.state == .walk || partner.state == .sit),
                      abs(((partner.targetX ?? partner.x) - (c.targetX ?? c.x)) * c.facing - Self.bodySpacing) < 0.01 else {
                    endPawPlay(&world.critters[i])
                    continue
                }
                // Do not start the gesture while either pet is still walking in.
                if c.state == .walk || partner.state == .walk { continue }
                if dt > 0, enc.timer == PetPawPlay.duration, enc.guided {
                    world.critters[i].emote = PetEmote(kind: .heart, t: 0, dur: 0.82)
                }
                if enc.timer <= dt {
                    endPawPlay(&world.critters[i])
                    continue
                }
            }
            enc.timer -= dt
            if enc.timer <= 0, world.critters[i].cursorResponse != nil {
                world.critters[i].state = .sit
                world.critters[i].intent = "watch_cursor"
            }
            world.critters[i].encounter = enc.timer > 0 ? enc : nil
        }
    }

    private func resolvePairwiseEncounters(_ world: inout WorkspaceWorld, dt: CGFloat) {
        tickEncounters(&world, dt: dt)
        for i in world.critters.indices {
            for j in (i + 1)..<world.critters.count {
                let a = world.critters[i], b = world.critters[j]
                guard canGreet(a, b) else { continue }
                let dx = b.x - a.x
                let dir: CGFloat = dx >= 0 ? 1 : -1
                let approaching = a.state == .walk && ((a.targetX ?? a.x) - a.x) * dir > 0
                let returning = b.state == .walk && ((b.targetX ?? b.x) - b.x) * dir < 0
                let movingMeet = (approaching || returning) && abs(dx) <= Self.bodySpacing + 24 &&
                    (a.state != .walk || approaching) && (b.state != .walk || returning)
                // Pets already lingering close together (e.g., right after sharing kibble)
                // can spontaneously greet and play without needing an active walk.
                let settledSocial = a.state == .sit || a.state == .sitWag || a.state == .sniff || a.state == .headTilt ||
                    b.state == .sit || b.state == .sitWag || b.state == .sniff || b.state == .headTilt
                let closeCalm = settledSocial && a.state != .walk && b.state != .walk && abs(dx) <= Self.bodySpacing + 46
                guard movingMeet || closeCalm else { continue }
                let pals = a.breed.preferredPal == b.breed
                if pals || (a.drives.sociability + b.drives.sociability > 0.42) ||
                    (a.drives.playfulness + b.drives.playfulness > 0.62) {
                    startDyadicSocial(&world, i, j, aToBDir: dir)
                }
            }
        }
    }

    private func availableToGreet(_ c: PetCritter) -> Bool {
        !c.fleeing && c.activeLink == nil && c.encounter == nil && c.cursorResponse == nil && c.meal == nil &&
        (c.state == .idle || c.state == .sit || c.state == .sniff || c.state == .headTilt ||
         c.state == .sitWag || c.state == .pant || c.state == .playbow || c.state == .crouch ||
         (c.state == .walk && c.gait != .bound))
    }

    private func canGreet(_ a: PetCritter, _ b: PetCritter) -> Bool {
        a.id != b.id && a.ledgeId == b.ledgeId && availableToGreet(a) && availableToGreet(b) &&
            a.socialCooldowns[b.id] == nil && b.socialCooldowns[a.id] == nil
    }

    private func releasePartner(of c: PetCritter, in world: inout WorkspaceWorld) {
        guard let pair = c.encounter,
              let j = world.critters.firstIndex(where: { $0.id == pair.partnerId && $0.encounter?.partnerId == c.id }) else { return }
        if pair.playingPaws { endPawPlay(&world.critters[j]) }
        else { world.critters[j].encounter = nil }
    }

    private func endPawPlay(_ c: inout PetCritter) {
        let toy = c.cursorResponse
        stopTravel(&c)
        c.cursorResponse = toy
        c.state = .sit
        c.intent = toy == nil ? "sit" : "watch_cursor"
    }

    private func tryPawPlay(_ world: inout WorkspaceWorld, _ aIdx: Int, _ bIdx: Int, dir: CGFloat,
                            toyMeeting: CGFloat?) -> Bool {
        let a = world.critters[aIdx], b = world.critters[bIdx]
        let pals = a.breed.preferredPal == b.breed
        guard a.kind == .cat || b.kind == .cat,
              a.hopZ == 0, b.hopZ == 0, a.hopVz == 0, b.hopVz == 0,
              let l = ledge(for: a.ledgeId), !l.active,
              toyMeeting != nil || (l.id == b.ledgeId && a.energy > 0.36 && b.energy > 0.36 &&
                                    abs(b.x - a.x) <= Self.bodySpacing + 46) else { return false }
        let middle = toyMeeting ?? (a.x + b.x) / 2
        let ax = middle - dir * Self.bodySpacing / 2, bx = middle + dir * Self.bodySpacing / 2
        guard (l.id != b.ledgeId || (min(ax, bx) >= l.x0 && max(ax, bx) <= l.x1)),
              abs(reachableX(world, for: a, toward: ax) - ax) < 0.01,
              abs(reachableX(world, for: b, toward: bx) - bx) < 0.01 else { return false }
        let eagerness = (a.drives.playfulness + b.drives.playfulness) / 2
        guard toyMeeting != nil || rng.nextUnit() < (pals ? 0.46 : 0.34) + eagerness * 0.36 else { return false }

        let lead = a.kind == .cat && (b.kind == .dog || rng.nextUnit() < 0.5) ? aIdx : bIdx
        for (i, other, x) in [(aIdx, b.id, ax), (bIdx, a.id, bx)] {
            var c = world.critters[i]
            c.squash = 0
            c.emote = nil
            c.stateTimer = rng.range(0.45, 1.4)
            c.state = .walk
            c.gait = toyMeeting == nil ? .stroll : .trot
            c.targetX = x
            c.intent = i == lead ? "paw_bat" : (c.kind == .cat ? "paw_reply" : "offer_paw")
            c.encounter = PetEncounter(partnerId: other, role: i == lead ? .pawLead : .pawReply,
                                       timer: PetPawPlay.duration, guided: toyMeeting != nil)
            world.critters[i] = c
        }
        return true
    }

    private func startDyadicSocial(_ world: inout WorkspaceWorld, _ aIdx: Int, _ bIdx: Int, aToBDir: CGFloat,
                                   toyMeeting: CGFloat? = nil) {
        let pa = world.critters[aIdx].breed.personality
        let pb = world.critters[bIdx].breed.personality
        let aId = world.critters[aIdx].id
        let bId = world.critters[bIdx].id
        let pals = world.critters[aIdx].breed.preferredPal == world.critters[bIdx].breed
        // Give each pair time to separate or rest before the next check-in.
        let cd = pals ? rng.range(8.5, 13.5) : rng.range(9.0, 14.5)
        world.critters[aIdx].socialCooldowns[bId] = cd
        world.critters[bIdx].socialCooldowns[aId] = cd

        stopTravel(&world.critters[aIdx])
        stopTravel(&world.critters[bIdx])
        world.critters[aIdx].facing = aToBDir
        world.critters[bIdx].facing = -aToBDir
        if tryPawPlay(&world, aIdx, bIdx, dir: aToBDir, toyMeeting: toyMeeting) { return }

        let playful = (world.critters[aIdx].drives.playfulness + world.critters[bIdx].drives.playfulness) * 0.5 > 0.36
            && ((pa.playPref + pb.playPref) * 0.5 > 0.42 || pals)
        let dur = rng.range(1.25, 1.95)

        if toyMeeting != nil {
            // Dogs answer a play bow with a wag. A pair without room to
            // extend their paws can still acknowledge each other in place.
            for idx in [aIdx, bIdx] {
                world.critters[idx].state = world.critters[idx].kind == .cat ? .sniff : (idx == aIdx ? .playbow : .sitWag)
                world.critters[idx].intent = idx == aIdx ? "play_invite" : "play_respond"
                world.critters[idx].emote = PetEmote(kind: .heart, t: 0, dur: 0.9)
            }
        } else if pals && (!playful || rng.nextUnit() < 0.45) {
            // Old friends often just check in and linger, each on their own clock.
            for idx in [aIdx, bIdx] {
                let cat = world.critters[idx].kind == .cat
                world.critters[idx].state = cat ? .sniff : .sitWag
                world.critters[idx].intent = "pal_greeting"
                world.critters[idx].routineQueue = [
                    PetRoutineStep(state: cat ? .loaf : .lieDown, dur: rng.range(4.0, 8.5), intent: "pal_rest")
                ]
            }
        } else if playful {
            let bothDogs = world.critters[aIdx].kind == .dog && world.critters[bIdx].kind == .dog
            world.critters[aIdx].state = world.critters[aIdx].kind == .dog ? .playbow : .crouch
            world.critters[bIdx].state = bothDogs ? .sitWag : (world.critters[bIdx].kind == .dog ? .sitWag : .crouch)
            world.critters[aIdx].intent = "play_invite"
            world.critters[bIdx].intent = "play_respond"
            if bothDogs {
                world.critters[aIdx].hopVz = -62
                world.critters[aIdx].emote = PetEmote(kind: rng.nextUnit() < 0.5 ? .heart : .note, t: 0, dur: 0.9)
                world.critters[bIdx].emote = PetEmote(kind: .heart, t: 0, dur: 0.85)
            } else if rng.nextUnit() < 0.72 {
                world.critters[aIdx].emote = PetEmote(kind: .heart, t: 0, dur: 0.9)
            }
            if let l = ledge(for: world.critters[aIdx].ledgeId) {
                let dashX = walkGoal(world, for: world.critters[aIdx], on: l, toward: world.critters[aIdx].x - aToBDir * 115)
                if bothDogs {
                    let replyX = walkGoal(world, for: world.critters[bIdx], on: l, toward: world.critters[bIdx].x + aToBDir * 85)
                    world.critters[aIdx].routineQueue = [
                        PetRoutineStep(state: .bark, dur: 0.55, intent: "play_bark", emote: .note, emoteDur: 0.7, hopVz: -56),
                        PetRoutineStep(state: .walk, intent: "play_dash", targetX: dashX, gait: .bound),
                        PetRoutineStep(state: .pant, dur: 1.5, intent: "cooldown")
                    ]
                    world.critters[bIdx].routineQueue = [
                        PetRoutineStep(state: .playbow, dur: 0.75, intent: "play_bow_reply", hopVz: -58),
                        PetRoutineStep(state: .walk, intent: "play_hop_dash", targetX: replyX, gait: .bound),
                        PetRoutineStep(state: .sitWag, dur: 1.4, intent: "watch_friend")
                    ]
                } else {
                    world.critters[aIdx].routineQueue = [
                        PetRoutineStep(state: .walk, intent: "play_dash", targetX: dashX, gait: .bound),
                        PetRoutineStep(state: world.critters[aIdx].kind == .dog ? .pant : .groom, dur: 1.6, intent: "cooldown")
                    ]
                    world.critters[bIdx].routineQueue = [
                        PetRoutineStep(state: world.critters[bIdx].kind == .dog ? .playbow : .sit,
                                       dur: 0.95, intent: "watch_friend",
                                       hopVz: world.critters[bIdx].kind == .dog ? -50 : nil),
                        PetRoutineStep(state: world.critters[bIdx].kind == .dog ? .sitWag : .sit, dur: 1.1, intent: "watch_friend")
                    ]
                }
            }
        } else {
            world.critters[aIdx].state = .sniff
            world.critters[bIdx].state = world.critters[bIdx].kind == .dog
                ? (rng.nextUnit() < 0.55 ? .headTilt : .sitWag)
                : .sit
            world.critters[aIdx].intent = "greet_sniff"
            world.critters[bIdx].intent = "greet_ack"
            if rng.nextUnit() < 0.50 {
                world.critters[bIdx].emote = PetEmote(kind: .heart, t: 0, dur: 0.85)
            }
            if rng.nextUnit() < 0.45, let l = ledge(for: world.critters[aIdx].ledgeId) {
                let awayX = walkGoal(world, for: world.critters[aIdx], on: l, toward: world.critters[aIdx].x - aToBDir * 78)
                world.critters[aIdx].routineQueue = [
                    PetRoutineStep(state: .walk, intent: "peel_off", targetX: awayX, gait: .stroll)
                ]
            } else {
                world.critters[aIdx].routineQueue = [
                    PetRoutineStep(state: world.critters[aIdx].kind == .dog ? .sitWag : .sit,
                                   dur: rng.range(1.2, 2.2), intent: "greet_linger")
                ]
            }
        }
        world.critters[aIdx].stateTimer = dur
        world.critters[bIdx].stateTimer = dur
        world.critters[aIdx].encounter = PetEncounter(partnerId: bId, role: .socialA, timer: dur, guided: toyMeeting != nil)
        world.critters[bIdx].encounter = PetEncounter(partnerId: aId, role: .socialB, timer: dur, guided: toyMeeting != nil)
    }

    // MARK: - Layer 3 & 4: Continuous Utility Decision & Legal Posture Graph

    // An occasional visit, chosen between activities. Only one friend initiates
    // and a visitor uses the same routes and clearance rules as any other walk.
    private func visitPal(_ world: inout WorkspaceWorld, index i: Int, on l: PetLedge, arriving: Bool = false) -> Bool {
        let c = world.critters[i]
        guard let breed = c.breed.preferredPal, !l.active, !c.fleeing,
              let j = world.critters.firstIndex(where: { $0.breed == breed }) else { return false }
        let pal = world.critters[j]
        guard pal.state != .hide, !pal.fleeing, !pal.inTransit, pal.encounter == nil, pal.cursorResponse == nil, pal.meal == nil,
              c.socialCooldowns[pal.id] == nil, pal.socialCooldowns[c.id] == nil,
              let home = ledge(for: pal.ledgeId), !home.active else { return false }
        if !arriving {
            guard c.drives.energy > 0.38, c.drives.alertness < 0.65, c.curiosityTargetLedgeId == nil,
                  rng.nextUnit() < 0.29 + c.drives.sociability * 0.32 + c.breed.personality.socialPref * 0.21 else { return false }
        }
        if pal.visitingPal {
            world.critters[i].state = c.kind == .cat ? .sit : .headTilt
            world.critters[i].facing = pal.x >= c.x ? 1 : -1
            world.critters[i].stateTimer = rng.range(1.6, 3.8)
            world.critters[i].intent = "watch_pal"
            return true
        }
        guard pal.activeLink == nil else { return false }
        if home.id != l.id {
            guard !arriving, let link = links.first(where: {
                $0.from == l.id && $0.to == home.id && canUseLink(c.breed, $0) &&
                reachableX(world, for: c, toward: $0.fromX) == $0.fromX && crossingIsClear($0, for: c, in: world)
            }) else { return false }
            world.critters[i].activeLink = link
            world.critters[i].targetX = link.fromX
        } else {
            let dir: CGFloat = pal.x >= c.x ? 1 : -1
            if abs(pal.x - c.x) <= 103 {
                if canGreet(c, pal) && pal.state != .walk {
                    startDyadicSocial(&world, i, j, aToBDir: dir)
                } else {
                    // Quiet company beside a resting friend never changes their state.
                    world.critters[i].state = c.kind == .cat ? .loaf : .lieDown
                    world.critters[i].stateTimer = rng.range(4.2, 8.0)
                    world.critters[i].facing = dir
                    world.critters[i].intent = "pal_rest"
                    world.critters[i].socialCooldowns[pal.id] = rng.range(9, 15)
                }
                return true
            }
            let x = clamp(pal.x - dir * rng.range(74, 92), l.x0, l.x1)
            guard abs(reachableX(world, for: c, toward: x) - x) < 1 else { return false }
            world.critters[i].targetX = x
        }
        world.critters[i].visitingPal = true
        world.critters[i].state = .walk
        world.critters[i].gait = c.kind == .dog ? .trot : .stroll
        world.critters[i].intent = "visit_pal"
        return true
    }

    private func chooseNextIntention(_ world: inout WorkspaceWorld, index i: Int) {
        if world.critters[i].cursorResponse != nil {
            settleCursorPet(&world.critters[i])
            return
        }
        guard let l = ledge(for: world.critters[i].ledgeId) else { return }
        if l.active {
            leavePane(&world, index: i, on: l)
            return
        }
        let p = world.critters[i].breed.personality
        let d = world.critters[i].drives
        let kind = world.critters[i].kind

        // 1. Pop queued legal posture / routine steps first
        if !world.critters[i].routineQueue.isEmpty {
            let step = world.critters[i].routineQueue.removeFirst()
            if step.state == .walk, let tx = step.targetX {
                world.critters[i].targetX = clamp(tx, l.x0, l.x1)
                world.critters[i].gait = step.gait ?? .stroll
                world.critters[i].state = .walk
                world.critters[i].intent = step.intent ?? "walk"
                return
            }
            world.critters[i].state = step.state
            world.critters[i].stateTimer = step.dur
            world.critters[i].intent = step.intent ?? step.state.rawValue
            if let em = step.emote {
                world.critters[i].emote = PetEmote(kind: em, t: 0, dur: step.emoteDur)
            }
            if let vz = step.hopVz {
                world.critters[i].hopVz = vz
            }
            return
        }

        // 2. Legal Posture Graph: waking from sleep MUST stretch first
        if world.critters[i].state == .sleep && d.energy > 0.78 {
            world.critters[i].state = .stretch
            world.critters[i].stateTimer = rng.range(0.85, 1.15)
            world.critters[i].intent = "wake_stretch"
            world.critters[i].routineQueue = [
                PetRoutineStep(state: kind == .cat ? .sit : .idle, dur: 0.75, intent: "wake_orient")
            ]
            return
        }

        let w = warmth(of: l)
        let el = elevation(of: l)
        let vant = vantage(on: l, x: world.critters[i].x)
        let novHere = novelty(of: world.critters[i], ledgeId: l.id)

        let arriving = world.critters[i].visitingPal
        world.critters[i].visitingPal = false
        if visitPal(&world, index: i, on: l, arriving: arriving) { return }
        let selfCritter = world.critters[i]
        let visiblePeers = world.critters.filter { other in
            guard canSeeCritter(selfCritter, other), canGreet(selfCritter, other) else { return false }
            let limit = reachableX(world, for: selfCritter, toward: other.x)
            return abs(limit - other.x) <= Self.bodySpacing + 1
        }.sorted { abs($0.x - selfCritter.x) < abs($1.x - selfCritter.x) }

        let curState = world.critters[i].state
        let uRest = (1 - d.energy) * (0.65 + p.restPref * 0.55) + w * p.warmthPref * 0.35 + ((curState == .loaf || curState == .lieDown) ? 0.15 : 0)
        let uPerch = (0.28 + vant * 0.32 + el * 0.25) * (0.4 + p.vantagePref * 0.7) * d.energy
        let uInvestigate = d.curiosity * (0.55 + p.explorePref * 0.65) + (world.critters[i].curiosityTargetLedgeId != nil ? 0.28 : 0)
        let uSocial: CGFloat = {
            guard let nearest = visiblePeers.first else { return 0 }
            let nearBonus: CGFloat = abs(nearest.x - selfCritter.x) < 150 ? 0.16 : 0
            return 0.34 + d.sociability * (0.68 + p.socialPref * 0.80) + nearBonus
        }()
        let uPlay = d.energy > 0.52 ? d.playfulness * (0.45 + p.playPref * 0.75) : 0
        let uGroom: CGFloat = kind == .cat ? (0.24 + (1 - d.alertness) * 0.22 + (curState == .sit ? 0.14 : 0)) : 0
        let uRoam = (0.34 + p.explorePref * 0.35) * d.energy

        let options: [(String, CGFloat)] = [
            ("rest", uRest), ("perch", uPerch), ("investigate", uInvestigate),
            ("social", uSocial), ("play", uPlay), ("groom", uGroom), ("roam", uRoam)
        ]
        var bestKey = "roam"
        var bestScore: CGFloat = -1
        for (k, v) in options {
            let jittered = v + rng.range(0, 0.14)
            if jittered > bestScore {
                bestScore = jittered
                bestKey = k
            }
        }

        switch bestKey {
        case "rest":
            world.critters[i].vx = 0
            if d.energy < 0.34 {
                if curState != .loaf && curState != .lieDown && curState != .sleep {
                    world.critters[i].state = kind == .cat ? .loaf : .lieDown
                    world.critters[i].stateTimer = rng.range(2.2, 3.8)
                    world.critters[i].routineQueue = [
                        PetRoutineStep(state: .sleep, dur: rng.range(7.0, 13.0), intent: "deep_nap")
                    ]
                    world.critters[i].intent = kind == .cat ? "settle_loaf" : "settle_sploot"
                } else {
                    world.critters[i].state = .sleep
                    world.critters[i].stateTimer = rng.range(7.5, 13.5)
                    world.critters[i].intent = "deep_nap"
                }
            } else {
                world.critters[i].state = kind == .cat ? .loaf : .lieDown
                world.critters[i].stateTimer = rng.range(3.6, 7.2)
                world.critters[i].intent = kind == .cat ? "cozy_loaf" : (world.critters[i].breed == .corgi ? "corgi_sploot" : "relaxed_rest")
            }

        case "groom":
            world.critters[i].vx = 0
            world.critters[i].state = .groom
            world.critters[i].stateTimer = rng.range(2.8, 4.8)
            world.critters[i].intent = "groom_cycle"

        case "perch":
            if vant < 0.52 && (l.x1 - l.x0) > 120 {
                let corner = rng.nextUnit() < 0.5 ? l.x0 + 24 : l.x1 - 24
                let fx = walkGoal(world, for: selfCritter, on: l, toward: corner)
                world.critters[i].targetX = fx
                world.critters[i].gait = .stroll
                world.critters[i].state = .walk
                world.critters[i].intent = "seek_vantage"
                world.critters[i].routineQueue = [
                    PetRoutineStep(state: .sit, dur: rng.range(3.0, 5.5), intent: "vantage_watch")
                ]
            } else {
                world.critters[i].vx = 0
                world.critters[i].facing = world.critters[i].x < (l.x0 + l.x1) * 0.5 ? 1 : -1
                world.critters[i].state = (kind == .dog && rng.nextUnit() < 0.35) ? .headTilt : .sit
                world.critters[i].stateTimer = rng.range(2.6, 5.2)
                world.critters[i].intent = "vantage_watch"
            }

        case "social":
            if let peer = visiblePeers.first, let peerIdx = world.critters.firstIndex(where: { $0.id == peer.id }) {
                let dir: CGFloat = peer.x >= world.critters[i].x ? 1 : -1
                let stopX = reachableX(world, for: selfCritter, toward: peer.x - dir * (Self.bodySpacing + 6))
                if abs(peer.x - selfCritter.x) > Self.bodySpacing + 14 {
                    world.critters[i].targetX = stopX
                    world.critters[i].gait = .trot
                    world.critters[i].state = .walk
                    world.critters[i].intent = "approach_friend"
                } else {
                    startDyadicSocial(&world, i, peerIdx, aToBDir: dir)
                }
            } else {
                world.critters[i].state = .idle
                world.critters[i].stateTimer = 1.5
            }

        case "play":
            let farSide = world.critters[i].x < (l.x0 + l.x1) * 0.5 ? l.x1 - 28 : l.x0 + 28
            let openX = walkGoal(world, for: selfCritter, on: l, toward: farSide)
            if abs(openX - world.critters[i].x) > 65 {
                world.critters[i].vx = 0
                world.critters[i].facing = openX >= world.critters[i].x ? 1 : -1
                world.critters[i].state = kind == .cat ? .crouch : .playbow
                world.critters[i].stateTimer = rng.range(0.75, 1.15)
                world.critters[i].intent = kind == .cat ? "stalk_crouch" : "play_prep"
                world.critters[i].routineQueue = [
                    PetRoutineStep(state: .walk, intent: "play_bound", targetX: openX, gait: .bound),
                    PetRoutineStep(state: kind == .dog ? .pant : .groom, dur: rng.range(1.8, 2.8), intent: "post_play_cooldown")
                ]
                return
            }
            fallthrough

        default:
            // Investigate or Roam across the reachable spatial manifold
            let inactive = ledges.filter { !$0.active }
            var bestDest = l
            var bestDestScore: CGFloat = -999
            var bestPath: [PetLink]?

            for dest in inactive {
                var path: [PetLink]?
                if dest.id != l.id {
                    path = findPath(breed: world.critters[i].breed, startLedgeId: l.id, isTarget: { $0 == dest.id })
                    guard let first = path?.first,
                          reachableX(world, for: selfCritter, toward: first.fromX) == first.fromX,
                          crossingIsClear(first, for: selfCritter, in: world) else { continue }
                }
                let nov = novelty(of: world.critters[i], ledgeId: dest.id)
                let dw = warmth(of: dest)
                let del = elevation(of: dest)
                let dch = chime(of: dest)
                let docc = occupancy(in: world, on: dest.id, excludeId: world.critters[i].id)
                let travelPen = (path?.reduce(0) { $0 + $1.dist } ?? 0) * 0.0012
                var sc = nov * (0.55 + p.explorePref * 0.7)
                    + dw * p.warmthPref * 0.55
                    + del * p.elevationPref * 0.55
                    + dch * 0.65
                    - docc * (0.55 + (1 - p.socialPref) * 0.55)
                    - travelPen
                    + rng.range(0, 0.25)
                // Awake neighbors are a reason to cross a seam. Only one
                // visitor heads over at a time to join a lightly populated shelf.
                if path?.count == 1, d.energy > 0.38,
                   !world.critters.contains(where: { $0.activeLink?.to == dest.id }) {
                    let neighbors = world.critters.filter { $0.ledgeId == dest.id && !$0.isOffstage }
                    if (1...2).contains(neighbors.count),
                       neighbors.contains(where: { other in
                           availableToGreet(other) &&
                           selfCritter.socialCooldowns[other.id] == nil &&
                           other.socialCooldowns[selfCritter.id] == nil
                       }) {
                        sc += 0.38 + 0.44 * p.socialPref + 0.32 * d.sociability
                    }
                }
                if world.critters[i].curiosityTargetLedgeId == dest.id { sc += 0.55 }
                if sc > bestDestScore {
                    bestDestScore = sc
                    bestDest = dest
                    bestPath = path
                }
            }

            if bestDest.id != l.id, var path = bestPath, !path.isEmpty {
                world.critters[i].curiosityTargetLedgeId = nil
                let firstLink = path.removeFirst()
                world.critters[i].path = path
                world.critters[i].activeLink = firstLink
                world.critters[i].targetX = firstLink.fromX
                world.critters[i].gait = bestKey == "investigate" ? .trot : .stroll
                world.critters[i].state = .walk
                world.critters[i].intent = "travel_to:\(bestDest.id)"
                world.critters[i].routineQueue = [
                    PetRoutineStep(state: .sniff, dur: rng.range(1.1, 1.8), intent: "inspect_arrival")
                ]
                return
            }

            world.critters[i].curiosityTargetLedgeId = nil
            let randX = rng.range(l.x0 + 18, max(l.x0 + 18, l.x1 - 18))
            let destX = walkGoal(world, for: selfCritter, on: l, toward: randX)
            if abs(destX - world.critters[i].x) > 22 {
                world.critters[i].targetX = destX
                world.critters[i].gait = bestKey == "investigate" ? .trot : .stroll
                world.critters[i].state = .walk
                world.critters[i].intent = bestKey == "investigate" ? "investigate_spot" : "roam"
                if bestKey == "investigate" || novHere > 0.45 {
                    world.critters[i].routineQueue = [
                        PetRoutineStep(state: .sniff, dur: rng.range(1.1, 1.9), intent: "sniff_spot")
                    ]
                }
            } else {
                world.critters[i].vx = 0
                world.critters[i].state = .sniff
                world.critters[i].stateTimer = rng.range(1.2, 2.0)
                world.critters[i].intent = "sniff_local"
            }
        }
    }

    // MARK: - Portal Traversal & Motion Advancement

    private func startLink(_ world: inout WorkspaceWorld, index i: Int, link: PetLink) {
        guard ledge(for: link.to)?.active == false, crossingIsClear(link, for: world.critters[i], in: world) else {
            yieldPath(&world, index: i)
            return
        }
        world.critters[i].facing = link.toX >= link.fromX ? 1 : -1
        let cx = world.critters[i].x
        let fleeing = world.critters[i].fleeing

        switch link.kind {
        case .climb:
            let goingUp = link.toY < link.fromY
            let shaftStartY = link.fromY + (goingUp ? -6 : 12)
            let shaftEndY = link.toY + (goingUp ? 12 : -6)
            let spd = max(36, world.critters[i].breed.climbSpeed)
            world.critters[i].climb = PetClimbMotion(
                phase: .prep, t: 0, goingUp: goingUp,
                prepDur: 0.14, mountDur: 0.22,
                shaftDur: clamp(abs(shaftEndY - shaftStartY) / spd, 0.30, 2.8),
                dismountDur: 0.24,
                fromX: cx, fromY: link.fromY, seamX: link.seamX,
                toX: link.toX, toY: link.toY,
                shaftStartY: shaftStartY, shaftEndY: shaftEndY, stepPhase: 0
            )
            world.critters[i].state = .climb
            world.critters[i].vx = 0

        case .seam:
            let dur = clamp(abs(link.toX - cx) / (fleeing ? 150 : 62), 0.16, 0.45)
            world.critters[i].leap = PetLeapMotion(
                kind: .seam, phase: .air, t: 0,
                coilDur: 0, airDur: dur, landDur: 0.04,
                fromX: cx, fromY: link.fromY, toX: link.toX, toY: link.toY,
                vx: (link.toX - cx) / dur,
                vy0: (link.toY - link.fromY) / dur - 24,
                g: 48 / dur,
                wiggle: false
            )
            world.critters[i].state = .leap

        case .drop, .leap:
            let dx = link.toX - cx
            let dy = link.toY - link.fromY
            let airDur = clamp(hypot(dx, dy) / (fleeing ? 260 : 210), 0.26, 0.62)
            let g: CGFloat = 740
            world.critters[i].leap = PetLeapMotion(
                kind: link.kind, phase: .coil, t: 0,
                coilDur: fleeing ? 0.08 : 0.24, airDur: airDur, landDur: 0.13,
                fromX: cx, fromY: link.fromY, toX: link.toX, toY: link.toY,
                vx: dx / airDur,
                vy0: (dy - 0.5 * g * airDur * airDur) / airDur,
                g: g,
                wiggle: !fleeing && world.critters[i].kind == .cat && link.kind == .leap
            )
            world.critters[i].state = .leap
            world.critters[i].vx = 0
        }
    }

    private func finishLink(_ world: inout WorkspaceWorld, index i: Int) {
        guard let link = world.critters[i].activeLink else { return }
        world.critters[i].ledgeId = link.to
        world.critters[i].x = link.toX
        world.critters[i].y = link.toY
        world.critters[i].climb = nil
        world.critters[i].leap = nil
        world.critters[i].activeLink = nil
        world.critters[i].squash = 0.26
        if let l = ledge(for: link.to), l.active {
            leavePane(&world, index: i, on: l)
            return
        }

        // Landing dust puff
        world.vfx.append(PetVfx(
            kind: .dust, x: link.toX, y: link.toY - 2,
            vx: -world.critters[i].facing * 18, vy: -22,
            t: 0, dur: 0.34, size: 2.5
        ))

        if !world.critters[i].path.isEmpty {
            let nextLink = world.critters[i].path.removeFirst()
            world.critters[i].activeLink = nextLink
            world.critters[i].targetX = nextLink.fromX
            world.critters[i].state = .walk
            return
        }

        world.critters[i].fleeing = false
        world.critters[i].targetX = nil
        world.critters[i].state = .idle
        if world.critters[i].cursorResponse != nil {
            world.critters[i].vx = 0
            world.critters[i].stateTimer = 0.7
            world.critters[i].intent = "follow_cursor"
            return
        }
        if let meal = world.critters[i].meal, world.kibble.contains(where: {
            $0.id == meal.foodID && $0.ledgeId == link.to
        }) {
            world.critters[i].state = .walk
            world.critters[i].targetX = meal.spot
            return
        }
        world.critters[i].meal = nil
        if let l = ledge(for: link.to) {
            if world.critters[i].visitingPal {
                world.critters[i].visitingPal = false
                if visitPal(&world, index: i, on: l, arriving: true) { return }
            }
            let pref = world.critters[i].x + world.critters[i].facing * 42
            let freeX = walkGoal(world, for: world.critters[i], on: l, toward: pref)
            if abs(freeX - world.critters[i].x) > 12 {
                world.critters[i].targetX = freeX
                world.critters[i].gait = .stroll
                world.critters[i].state = .walk
                return
            }
        }
        world.critters[i].vx = 0
        chooseNextIntention(&world, index: i)
    }

    private func yieldPath(_ world: inout WorkspaceWorld, index i: Int) {
        if world.critters[i].cursorResponse != nil {
            settleCursorPet(&world.critters[i])
            return
        }
        if world.critters[i].fleeing, let l = ledge(for: world.critters[i].ledgeId), l.active {
            leavePane(&world, index: i, on: l)
            return
        }
        stopTravel(&world.critters[i])
        world.critters[i].state = world.critters[i].kind == .cat ? .sit : .sniff
        world.critters[i].stateTimer = rng.range(1.0, 2.4)
        world.critters[i].intent = "yield"
    }

    private func advanceCritter(_ world: inout WorkspaceWorld, index i: Int, dt: CGFloat) {
        let p = world.critters[i].breed.personality
        world.critters[i].animTime += dt
        world.critters[i].squash *= max(0, 1 - dt * 10)

        // Blink cycle
        if world.critters[i].blinkLeft > 0 {
            world.critters[i].blinkLeft = max(0, world.critters[i].blinkLeft - dt)
        } else {
            world.critters[i].blinkCooldown -= dt
            if world.critters[i].blinkCooldown <= 0 {
                world.critters[i].blinkLeft = 0.13
                world.critters[i].blinkCooldown = rng.range(2.6, 6.2)
            }
        }

        // Expressive micro-hop physics
        if world.critters[i].hopZ < 0 || world.critters[i].hopVz != 0 {
            world.critters[i].hopVz += 460 * dt
            world.critters[i].hopZ += world.critters[i].hopVz * dt
            if world.critters[i].hopZ >= 0 {
                world.critters[i].hopZ = 0
                world.critters[i].hopVz = 0
                world.critters[i].squash = 0.22
            }
        }

        // Emote decay
        if var em = world.critters[i].emote {
            em.t += dt
            world.critters[i].emote = em.t < em.dur ? em : nil
        }

        // Sleeping zZz particles
        if world.critters[i].state == .sleep && rng.nextUnit() < dt * 0.55 {
            world.vfx.append(PetVfx(
                kind: .zzz,
                x: world.critters[i].x + world.critters[i].facing * 8,
                y: world.critters[i].y - 26,
                vx: 5, vy: -14, t: 0, dur: 1.5, size: 1
            ))
        }

        if world.critters[i].isOffstage { return }
        if world.critters[i].state == .eat {
            eatKibble(&world, index: i, dt: dt)
            return
        }
        if world.critters[i].state != .walk && !world.critters[i].inTransit &&
            (world.critters[i].cursorResponse != nil || world.critters[i].encounter?.playingPaws == true) { return }

        // Climbing state
        if world.critters[i].state == .climb, var cl = world.critters[i].climb {
            cl.t += dt
            switch cl.phase {
            case .prep:
                if cl.t >= cl.prepDur { cl.phase = .mount; cl.t = 0 }
            case .mount:
                let u = clamp(cl.t / max(0.01, cl.mountDur), 0, 1)
                world.critters[i].x = lerp(cl.fromX, cl.seamX, u)
                world.critters[i].y = lerp(cl.fromY, cl.shaftStartY, u) - sin(u * .pi) * 8
                if u >= 1 { cl.phase = .shaft; cl.t = 0 }
            case .shaft:
                let u = clamp(cl.t / max(0.01, cl.shaftDur), 0, 1)
                world.critters[i].x = cl.seamX
                world.critters[i].y = lerp(cl.shaftStartY, cl.shaftEndY, u)
                cl.stepPhase = Int(floor(cl.t * 7.5))
                if u >= 1 { cl.phase = .dismount; cl.t = 0 }
            case .dismount:
                let u = clamp(cl.t / max(0.01, cl.dismountDur), 0, 1)
                world.critters[i].x = lerp(cl.seamX, cl.toX, u)
                world.critters[i].y = lerp(cl.shaftEndY, cl.toY, u) - sin(u * .pi) * 10
                if u >= 1 {
                    world.critters[i].climb = cl
                    finishLink(&world, index: i)
                    return
                }
            }
            world.critters[i].climb = cl
            return
        }

        // Leaping / seam-crossing state
        if world.critters[i].state == .leap, var lp = world.critters[i].leap {
            lp.t += dt
            switch lp.phase {
            case .coil:
                if lp.t >= lp.coilDur { lp.phase = .air; lp.t = 0 }
            case .air:
                let u = clamp(lp.t / max(0.01, lp.airDur), 0, 1)
                let tAir = u * lp.airDur
                world.critters[i].x = lp.fromX + lp.vx * tAir
                world.critters[i].y = lp.fromY + lp.vy0 * tAir + 0.5 * lp.g * tAir * tAir
                if u >= 1 {
                    world.critters[i].x = lp.toX
                    world.critters[i].y = lp.toY
                    lp.phase = .land
                    lp.t = 0
                    world.critters[i].squash = 0.28
                }
            case .land:
                if lp.t >= lp.landDur {
                    if world.critters[i].cursorHop != nil {
                        settleCursorPet(&world.critters[i])
                        if let l = ledge(for: world.critters[i].ledgeId), l.active {
                            leavePane(&world, index: i, on: l)
                        }
                    } else {
                        world.critters[i].leap = lp
                        finishLink(&world, index: i)
                    }
                    return
                }
            }
            world.critters[i].leap = lp
            return
        }

        // Walking state
        if world.critters[i].state == .walk {
            guard let l = ledge(for: world.critters[i].ledgeId), let targetX = world.critters[i].targetX else {
                world.critters[i].vx = 0
                world.critters[i].walkStallTime = 0
                chooseNextIntention(&world, index: i)
                return
            }

            let walkMinX = l.rawX0 + 6
            let walkMaxX = max(walkMinX, l.rawX1 - 6)
            let desired = clamp(targetX, walkMinX, walkMaxX)
            let clampedTargetX = reachableX(world, for: world.critters[i], toward: desired)
            let diff = clampedTargetX - world.critters[i].x
            if abs(diff) <= 1 {
                if abs(clampedTargetX - desired) > 0.01 {
                    yieldPath(&world, index: i)
                    return
                }
                world.critters[i].x = clampedTargetX
                world.critters[i].vx = 0
                world.critters[i].walkStallTime = 0
                if let link = world.critters[i].activeLink {
                    startLink(&world, index: i, link: link)
                } else if let meal = world.critters[i].meal,
                          let k = world.kibble.firstIndex(where: { $0.id == meal.foodID }) {
                    world.critters[i].facing = meal.facing
                    let food = world.kibble[k]
                    let nose = clampedTargetX + meal.facing * world.critters[i].breed.noseReach
                    if abs(nose - food.landing.x) > PetKibble.biteReach, food.age >= food.landedAt {
                        world.critters[i].meal?.pullingIn = true
                        let slide = clamp(nose - food.landing.x, -90 * dt, 90 * dt)
                        world.kibble[k].landing = CGPoint(x: food.landing.x + slide, y: food.landing.y)
                        return
                    }
                    world.critters[i].meal?.pullingIn = false
                    world.critters[i].targetX = nil
                    world.critters[i].state = .eat
                    world.critters[i].stateTimer = PetKibble.eatDuration + max(0, food.landedAt - food.age)
                    world.critters[i].intent = "eat_kibble"
                } else if world.critters[i].encounter?.playingPaws == true {
                    world.critters[i].targetX = nil
                    world.critters[i].state = .sit
                } else {
                    world.critters[i].targetX = nil
                    chooseNextIntention(&world, index: i)
                }
                return
            }

            let dir: CGFloat = diff >= 0 ? 1 : -1
            if world.critters[i].facing != dir && world.critters[i].turnTimer <= 0 {
                world.critters[i].facing = dir
                world.critters[i].turnTimer = world.critters[i].turnDur
            }
            if world.critters[i].turnTimer > 0 {
                world.critters[i].turnTimer = max(0, world.critters[i].turnTimer - dt)
                world.critters[i].vx *= 0.7
                world.critters[i].walkStallTime = 0
                return
            }

            var maxSpd: CGFloat = (world.critters[i].fleeing || world.critters[i].gait == .bound)
                ? p.sprintSpeed
                : (world.critters[i].gait == .trot ? p.walkSpeed * 1.28 : p.walkSpeed)
            if let meal = world.critters[i].meal, let food = world.kibble.first(where: { $0.id == meal.foodID }) {
                let urgency = world.dinnerUrgency(on: food.ledgeId)
                maxSpd *= 1 + 0.5 * urgency
            }
            let desiredVx = dir * min(maxSpd, abs(diff) * 8)
            world.critters[i].vx += (desiredVx - world.critters[i].vx) * min(1, dt * 11)
            let distance = clamp(dir * world.critters[i].vx * dt, 0, abs(diff))
            world.critters[i].x += dir * distance
            world.critters[i].y = l.y
            world.critters[i].stridePx += distance

            // Hard deadlock safety guard
            if abs(world.critters[i].x - world.critters[i].lastStepX) < 0.08 {
                world.critters[i].walkStallTime += dt
                if world.critters[i].walkStallTime > 0.3 {
                    yieldPath(&world, index: i)
                }
            } else {
                world.critters[i].walkStallTime = 0
            }
            return
        }

        // Timed posture states
        world.critters[i].walkStallTime = 0
        world.critters[i].vx *= max(0, 1 - dt * 12)
        world.critters[i].stateTimer -= dt
        if world.critters[i].stateTimer <= 0 {
            if world.critters[i].state == .startle && world.critters[i].fleeing {
                world.critters[i].state = .walk
            } else {
                chooseNextIntention(&world, index: i)
            }
        }
    }

    // MARK: - Layer 5: Frame Selection

    static func frameName(for c: PetCritter) -> String {
        if c.meal?.pullingIn == true { return "paw_reach" }
        if c.state == .sit, let enc = c.encounter, enc.playingPaws {
            return PetPawPlay.frame(enc, kind: c.kind)
        }
        // Borrow the alert silhouette for a beat without triggering flight.
        if let response = c.cursorResponse, !c.inTransit {
            if response.elapsed < PetCursorResponse.perkDuration,
               c.state != .sleep && c.state != .loaf && c.state != .lieDown { return "startle" }
            if response.pawTime > 0.24 { return "paw_lift" }
            if response.pawTime > 0.10 { return "paw_reach" }
            if response.pawTime > 0 { return "paw_flick" }
        }
        // The Shorthair sometimes settles with both paws on the sill to look at you.
        if c.breed == .americanShorthair, c.state == .idle || c.state == .sit,
           let response = c.cursorResponse, !response.follows, response.elapsed < 1.65 {
            switch response.elapsed {
            case 0.60..<0.70, 0.90..<1.04: return "window_blink_half"
            case 0.70..<0.90: return "window_blink"
            default: return "window_sit"
            }
        }
        if c.breed == .siberian {
            // A single ear flick as the cat notices the pointer.
            if let response = c.cursorResponse {
                let t = response.elapsed - PetCursorResponse.perkDuration
                if c.state == .idle && t < 0.225 {
                    return (0.055..<0.135).contains(t) ? "ear_back" : "ear_angle"
                }
                if c.state == .sit && t < 0.26 {
                    return (0.065..<0.155).contains(t) ? "sit_ear_back" : "sit_ear_angle"
                }
            }
            // Close and reopen the lids slowly on the normal blink clock.
            if c.state == .sit && c.blinkCooldown <= 0.665 {
                return (0.18..<0.53).contains(c.blinkCooldown) ? "sit_blink" : "sit_blink_half"
            }
        }
        let t = c.animTime
        switch c.state {
        case .startle: return "startle"
        case .sleep: return Int(floor(t * 1.15)) % 2 == 0 ? "sleep" : "sleep_breathe"
        case .loaf, .aside:
            if c.kind == .cat {
                return Int(floor(t * 1.25)) % 2 == 0 ? "loaf" : "loaf_breathe"
            }
            return Int(floor(t * 1.25)) % 2 == 0 ? "lie_down" : "lie_breathe"
        case .lieDown:
            if c.kind == .dog {
                return Int(floor(t * 1.25)) % 2 == 0 ? "lie_down" : "lie_breathe"
            }
            return Int(floor(t * 1.25)) % 2 == 0 ? "loaf" : "loaf_breathe"
        case .groom:
            if c.kind == .cat {
                return Int(floor(t * 2.2)) % 2 == 0 ? "groom" : "groom_b"
            }
            return "sit"
        case .stretch:
            return c.kind == .cat ? "stretch" : "playbow"
        case .sit: return "sit"
        case .sitWag:
            if c.kind == .dog {
                return Int(floor(t * 3.4)) % 2 == 0 ? "sit" : "sit_wag"
            }
            return "sit"
        case .sniff: return "sniff"
        case .eat:
            if c.stateTimer > PetKibble.eatDuration { return c.kind == .dog ? "head_tilt" : "idle" }
            if c.stateTimer < 0.48 { return c.kind == .dog && Int(floor(t * 3.4)) % 2 == 0 ? "sit_wag" : "sit" }
            return "sniff"
        case .crouch:
            return c.kind == .cat ? "crouch" : "playbow"
        case .headTilt:
            return c.kind == .dog ? "head_tilt" : "sit"
        case .pant:
            if c.kind == .dog {
                return Int(floor(t * 3.2)) % 2 == 0 ? "pant" : "idle_breathe"
            }
            return Int(floor(t * 2.2)) % 2 == 0 ? "groom" : "groom_b"
        case .playbow:
            return c.kind == .dog ? "playbow" : "crouch"
        case .bark:
            if c.kind == .dog {
                return Int(floor(t * 4.8)) % 2 == 0 ? "bark" : "idle"
            }
            return "sit"
        case .greet:
            return "sniff"
        case .climb:
            guard c.kind == .cat else { return "sprint_a" }
            if let cl = c.climb {
                switch cl.phase {
                case .prep: return "sprint_b"
                case .mount: return "sprint_a"
                case .dismount:
                    let p = cl.t / max(0.01, cl.dismountDur)
                    return p < 0.52 ? "sprint_a" : "sprint_b"
                case .shaft:
                    return cl.stepPhase % 2 == 0 ? "climb_a" : "climb_b"
                }
            }
            return Int(floor(t * 7.5)) % 2 == 0 ? "climb_a" : "climb_b"
        case .vault:
            return (c.vault?.t ?? 0) < 0.55 ? "sprint_a" : "sprint_b"
        case .leap:
            if let lp = c.leap {
                switch lp.phase {
                case .coil:
                    return c.fleeing ? "sprint_b" : (c.kind == .cat ? "crouch" : "playbow")
                case .land:
                    return "sprint_b"
                case .air:
                    if c.cursorHop != nil {
                        let progress = lp.t / lp.airDur
                        return (0.20...0.90).contains(progress) ? "sprint_a" : "sprint_b"
                    }
                    if lp.kind == .seam {
                        return (c.fleeing || c.gait == .bound) ? "sprint_a" : "walk_a"
                    }
                    let vy = lp.vy0 + lp.g * lp.t
                    if vy < -85 { return "sprint_a" }
                    if abs(vy) <= 85 { return "sprint_b" }
                    return lp.t > lp.airDur * 0.76 ? "sprint_a" : "sprint_b"
                }
            }
            return "sprint_a"
        case .walk:
            if c.turnTimer > 0 { return "idle_breathe" }
            let speed = abs(c.vx)
            if c.fleeing || c.gait == .bound || speed > c.breed.walkSpeed * 1.65 {
                return Int(floor(c.stridePx / 15)) % 2 == 0 ? "sprint_a" : "sprint_b"
            }
            let walkCycle = ["walk_a", "walk_b", "walk_c", "walk_d"]
            return walkCycle[Int(floor(c.stridePx / 7.5)) % 4]
        case .idle, .hide:
            if c.blinkLeft > 0 { return "blink" }
            let idleCycle = ["idle", "idle", "idle_breathe", "idle"]
            return idleCycle[Int(floor(t * 1.8)) % 4]
        }
    }

    private func clamp(_ v: CGFloat, _ lo: CGFloat, _ hi: CGFloat) -> CGFloat {
        max(lo, min(hi, v))
    }

    private func lerp(_ a: CGFloat, _ b: CGFloat, _ t: CGFloat) -> CGFloat {
        a + (b - a) * t
    }
}
