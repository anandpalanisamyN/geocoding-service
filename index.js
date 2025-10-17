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

// Validate address using AWS Location Service
async function validateAndGetCoordinates(addressText) {
    try {
        const command = new SearchPlaceIndexForTextCommand({
            IndexName: process.env.PLACE_INDEX_NAME,
            Text: addressText,
            MaxResults: 1,
        });

        const response = await client.send(command);
        const result = response.Results?.[0];

        if (!result) {
            return { isValid: false, reason: "No address found in AWS Location Service." };
        }

        const place = result.Place;
        const confidence = result.Relevance || 0;
        const formattedAddress = place.Label || "";

        // Reject if confidence is too low
        if (confidence < 0.9) {
            return { isValid: false, reason: "Address not accurate enough, please provide a valid address." };
        }

        const point = place.Geometry?.Point;
        if (!point) {
            return { isValid: false, reason: "No coordinates found for this address." };
        }

        return {
            isValid: true,
            formattedAddress,
            confidence,
            latitude: point[1],
            longitude: point[0],
        };
    } catch (error) {
        return { isValid: false, reason: "Error validating address: " + error.message };
    }
}

// Generate geohash & SHA256 hash
function generateLocationHashes(lat, lon, precision = 9) {
    const geohash = ngeohash.encode(lat, lon, precision);
    const sha256 = crypto
        .createHash("sha256")
        .update(`${lat.toFixed(6)},${lon.toFixed(6)}`)
        .digest("hex");

    return { geohash, sha256 };
}

// Endpoint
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

        // Construct full address string
        const addressParts = [
            addressLine1,
            addressLine2,
            street,
            city,
            state ? `${state} ${zipCode || ""}`.trim() : zipCode,
            country
        ].filter(part => part && part.trim() !== "");

        const addressText = addressParts.join(", ");

        // Validate address
        const validationResult = await validateAndGetCoordinates(addressText);

        if (!validationResult.isValid) {
            return res.status(400).json({
                isValid: false,
                message: validationResult.reason,
            });
        }

        // Generate hashes
        const hashes = generateLocationHashes(validationResult.latitude, validationResult.longitude);

        // Return geocodes
        res.json({
            isValid: true,
            formattedAddress: validationResult.formattedAddress,
            confidence: validationResult.confidence,
            geocode: {
                latitude: validationResult.latitude,
                longitude: validationResult.longitude,
            },
            hashes,
        });
    } catch (error) {
        console.error("Error:", error);
        res.status(500).json({ error: error.message });
    }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
