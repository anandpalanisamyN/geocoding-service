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

// AWS Location Service client
const client = new LocationClient({ region: "us-east-2" });

// Configurable relevance threshold
const RELEVANCE_THRESHOLD = parseFloat(process.env.AWS_RELEVANCE_THRESHOLD || "0.9");

// Validate address with retry + monitoring
async function validateAndGetCoordinates(addressText, retries = 2) {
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

        if (confidence < RELEVANCE_THRESHOLD) {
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
        console.error(`Error validating address: ${error.message}`);
        if (retries > 0) {
            console.log("Retrying...");
            return validateAndGetCoordinates(addressText, retries - 1);
        }
        return { isValid: false, reason: "Error validating address after retries." };
    }
}

// Generate geohash & SHA256
function generateLocationHashes(lat, lon, precision = 9) {
    const geohash = ngeohash.encode(lat, lon, precision);
    const sha256 = crypto.createHash("sha256").update(`${lat.toFixed(6)},${lon.toFixed(6)}`).digest("hex");
    return { geohash, sha256 };
}

// Main endpoint
app.post("/get-geocodes", async (req, res) => {
    try {
        const { addressLine1, addressLine2, street, city, state, country, zipCode } = req.body;

        const addressParts = [addressLine1, addressLine2, street, city, state, zipCode, country]
            .filter(Boolean)
            .map(part => part.trim())
            .filter(p => p.length > 0);

        const addressText = addressParts.join(", ");

        const validationResult = await validateAndGetCoordinates(addressText);

        if (!validationResult.isValid) {
            return res.status(400).json({
                isValid: false,
                message: validationResult.reason,
            });
        }

        const hashes = generateLocationHashes(validationResult.latitude, validationResult.longitude);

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
        console.error("Unexpected Error:", error);
        res.status(500).json({ error: error.message });
    }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`✅ Geocode Service running on port ${PORT}`));
