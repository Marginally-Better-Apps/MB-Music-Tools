import CryptoKit
import Foundation

enum ConnectError: Error, CustomStringConvertible {
    case usage
    case missing(String)
    case http(Int, String)
    case unexpected(String)
    case timedOut(String)

    var description: String {
        switch self {
        case .usage:
            "usage: asc.swift testflight|submit --version VERSION --build BUILD [--group NAME] [--whats-new TEXT]"
        case let .missing(name): "missing \(name)"
        case let .http(status, body): "App Store Connect returned \(status): \(body)"
        case let .unexpected(detail): "unexpected response: \(detail)"
        case let .timedOut(detail): "timed out waiting for \(detail)"
        }
    }
}

typealias JSON = [String: Any]

struct Connect {
    let keyID: String
    let issuerID: String
    let key: P256.Signing.PrivateKey

    init(environment: [String: String]) throws {
        guard let keyID = environment["ASC_KEY_ID"], !keyID.isEmpty else { throw ConnectError.missing("ASC_KEY_ID") }
        guard let issuerID = environment["ASC_ISSUER_ID"], !issuerID.isEmpty else { throw ConnectError.missing("ASC_ISSUER_ID") }
        let path = environment["ASC_KEY_PATH"]
            ?? "\(NSHomeDirectory())/.appstoreconnect/private_keys/AuthKey_\(keyID).p8"
        self.keyID = keyID
        self.issuerID = issuerID
        key = try P256.Signing.PrivateKey(pemRepresentation: String(contentsOfFile: path, encoding: .utf8))
    }

    private func token() throws -> String {
        let now = Int(Date().timeIntervalSince1970)
        let header = try Self.encode(["alg": "ES256", "kid": keyID, "typ": "JWT"])
        let claims = try Self.encode(["iss": issuerID, "iat": now, "exp": now + 1_200, "aud": "appstoreconnect-v1"])
        let signature = try key.signature(for: Data("\(header).\(claims)".utf8)).rawRepresentation
        return "\(header).\(claims).\(Self.base64URL(signature))"
    }

    private static func encode(_ object: JSON) throws -> String {
        base64URL(try JSONSerialization.data(withJSONObject: object, options: .sortedKeys))
    }

    private static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    @discardableResult
    func call(_ method: String, _ path: String, body: JSON? = nil) async throws -> JSON {
        guard let url = URL(string: "https://api.appstoreconnect.apple.com\(path)") else { throw ConnectError.unexpected(path) }
        var request = URLRequest(url: url, timeoutInterval: 60)
        request.httpMethod = method
        request.setValue("Bearer \(try token())", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let body { request.httpBody = try JSONSerialization.data(withJSONObject: body) }
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw ConnectError.http(status, String(bytes: data, encoding: .utf8) ?? "") }
        guard !data.isEmpty else { return [:] }
        return try JSONSerialization.jsonObject(with: data) as? JSON ?? [:]
    }

    func list(_ path: String) async throws -> [JSON] {
        try await call("GET", path)["data"] as? [JSON] ?? []
    }
}

struct Options {
    let command: String
    let version: String
    let build: String
    let group: String
    let whatsNew: String
    let appID: String

    init(arguments: [String], environment: [String: String]) throws {
        guard arguments.count > 1 else { throw ConnectError.usage }
        var values: [String: String] = [:]
        var index = 2
        while index + 1 < arguments.count {
            values[arguments[index]] = arguments[index + 1]
            index += 2
        }
        guard let version = values["--version"], let build = values["--build"] else { throw ConnectError.usage }
        command = arguments[1]
        self.version = version
        self.build = build
        group = values["--group"] ?? "Team"
        whatsNew = values["--whats-new"] ?? "Bug fixes and improvements."
        appID = environment["ASC_APP_ID"] ?? "6814243665"
    }
}

func identifier(_ resource: JSON?) throws -> String {
    guard let id = resource?["id"] as? String else { throw ConnectError.unexpected("resource without an id") }
    return id
}

func processedBuild(_ connect: Connect, _ options: Options) async throws -> String {
    let query = "/v1/builds?filter[app]=\(options.appID)&filter[version]=\(options.build)"
        + "&filter[preReleaseVersion.version]=\(options.version)&fields[builds]=processingState"
    for attempt in 1...90 {
        if let build = try await connect.list(query).first {
            let state = (build["attributes"] as? JSON)?["processingState"] as? String ?? "UNKNOWN"
            FileHandle.standardError.write(Data("build \(options.version) (\(options.build)): \(state)\n".utf8))
            if state == "VALID" { return try identifier(build) }
            if state == "FAILED" || state == "INVALID" { throw ConnectError.unexpected("build processing \(state)") }
        } else {
            FileHandle.standardError.write(Data("waiting for build \(options.build) to appear (\(attempt))\n".utf8))
        }
        try await Task.sleep(for: .seconds(30))
    }
    throw ConnectError.timedOut("build \(options.build)")
}

func addToTestFlight(_ connect: Connect, _ options: Options, build: String) async throws {
    let groups = try await connect.list("/v1/apps/\(options.appID)/betaGroups?limit=200")
    let group = groups.first { ($0["attributes"] as? JSON)?["name"] as? String == options.group }
    try await connect.call(
        "POST",
        "/v1/betaGroups/\(try identifier(group))/relationships/builds",
        body: ["data": [["type": "builds", "id": build]]]
    )
}

func submitForReview(_ connect: Connect, _ options: Options, build: String) async throws {
    let existing = try await connect.list(
        "/v1/apps/\(options.appID)/appStoreVersions?filter[versionString]=\(options.version)&filter[platform]=IOS"
    )
    let version: String
    if let found = existing.first {
        version = try identifier(found)
    } else {
        let created = try await connect.call("POST", "/v1/appStoreVersions", body: ["data": [
            "type": "appStoreVersions",
            "attributes": ["platform": "IOS", "versionString": options.version, "releaseType": "AFTER_APPROVAL"],
            "relationships": ["app": ["data": ["type": "apps", "id": options.appID]]],
        ]])
        version = try identifier(created["data"] as? JSON)
    }
    try await connect.call(
        "PATCH",
        "/v1/appStoreVersions/\(version)/relationships/build",
        body: ["data": ["type": "builds", "id": build]]
    )
    for localization in try await connect.list("/v1/appStoreVersions/\(version)/appStoreVersionLocalizations") {
        let id = try identifier(localization)
        try await connect.call("PATCH", "/v1/appStoreVersionLocalizations/\(id)", body: ["data": [
            "type": "appStoreVersionLocalizations", "id": id, "attributes": ["whatsNew": options.whatsNew],
        ]])
    }
    let submission = try await connect.call("POST", "/v1/reviewSubmissions", body: ["data": [
        "type": "reviewSubmissions",
        "attributes": ["platform": "IOS"],
        "relationships": ["app": ["data": ["type": "apps", "id": options.appID]]],
    ]])
    let submissionID = try identifier(submission["data"] as? JSON)
    try await connect.call("POST", "/v1/reviewSubmissionItems", body: ["data": [
        "type": "reviewSubmissionItems",
        "relationships": [
            "reviewSubmission": ["data": ["type": "reviewSubmissions", "id": submissionID]],
            "appStoreVersion": ["data": ["type": "appStoreVersions", "id": version]],
        ],
    ]])
    try await connect.call("PATCH", "/v1/reviewSubmissions/\(submissionID)", body: ["data": [
        "type": "reviewSubmissions", "id": submissionID, "attributes": ["submitted": true],
    ]])
}

let environment = ProcessInfo.processInfo.environment
do {
    let options = try Options(arguments: CommandLine.arguments, environment: environment)
    let connect = try Connect(environment: environment)
    let build = try await processedBuild(connect, options)
    switch options.command {
    case "testflight":
        try await addToTestFlight(connect, options, build: build)
        FileHandle.standardError.write(Data("added build \(options.build) to TestFlight group \(options.group)\n".utf8))
    case "submit":
        try await submitForReview(connect, options, build: build)
        FileHandle.standardError.write(Data("submitted \(options.version) (\(options.build)) for App Store review\n".utf8))
    default:
        throw ConnectError.usage
    }
} catch {
    FileHandle.standardError.write(Data("error: \(error)\n".utf8))
    exit(1)
}
