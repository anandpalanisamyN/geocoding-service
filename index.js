require("dotenv").config();
const express = require("express");
const bodyParser = require("body-parser");
const ngeohash = require("ngeohash");
const crypto = require("crypto");
const {
    LocationClient,
    SearchPlaceIndexForTextCommand,
} = require("@aws-sdk/client-location");

const app = express();
app.use(bodyParser.json());

// Initialize AWS Location Service client
const client = new LocationClient({ region: "us-east-2" });

async function getCoordinatesFromAddress(addressText) {
    const command = new SearchPlaceIndexForTextCommand({
        IndexName: process.env.PLACE_INDEX_NAME,
        Text: addressText,
        MaxResults: 1,
    });

    const response = await client.send(command);
    const point = response.Results?.[0]?.Place?.Geometry?.Point; // [lon, lat]
    if (!point) throw new Error("No coordinates found for this address");

    return {
        latitude: point[1],
        longitude: point[0],
    };
}

function generateLocationHashes(lat, lon, precision = 9) {
    const geohash = ngeohash.encode(lat, lon, precision);
    const sha256 = crypto
        .createHash("sha256")
        .update(`${lat.toFixed(6)},${lon.toFixed(6)}`)
        .digest("hex");

    return { geohash, sha256 };
}

app.post("/get-geocodes", async (req, res) => {
    try {
        const {
            addressLine1,
            addressLine2,
            street,
            city,
            state,
            country,
            zipCode,
        } = req.body;

        const addressParts = [
            addressLine1,
            addressLine2,
            street,
            city,
            state ? `${state} ${zipCode || ""}`.trim() : zipCode,
            country
        ].filter(part => part && part.trim() !== "");

        const addressText = addressParts.join(", ");

        // Step 1: Get coordinates from AWS Location
        const coords = await getCoordinatesFromAddress(addressText);

        // Step 2: Generate both Geohash and SHA256 hash
        const hashes = generateLocationHashes(coords.latitude, coords.longitude);

        res.json({
            inputAddress: addressText,
            coordinates: coords,
            hashes,
        });
    } catch (error) {
        console.error("Error hashing location:", error);
        res.status(500).json({ error: error.message });
    }
});


const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
