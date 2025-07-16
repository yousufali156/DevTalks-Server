// Backend Code (Express.js) - Fixed and Consolidated

// Import necessary modules
const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const jwt = require('jsonwebtoken');
const stripeLib = require('stripe');

// Load environment variables from .env file
dotenv.config();

// Create Express application
const app = express();
// Set the port from environment variables or default to 5000
const port = process.env.PORT || 5000;

// Use CORS middleware for cross-origin requests
app.use(cors());

// Optional: More specific CORS configuration if needed
// app.use(cors({
//     origin: ['http://localhost:5173/'],
//     credentials: true,
//     methods: ['GET','POST','PUT','PATCH','DELETE'],
// }));

// Use Express's built-in middleware to parse JSON request bodies
app.use(express.json());

// Initialize Stripe with your secret key
const stripe = stripeLib(process.env.STRIPE_SECRET_KEY);

// Set MongoDB connection URI
const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.mr3w9gn.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

// Create a new MongoClient with ServerApiVersion.v1
const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});

// Set the database name
const dbName = 'DevTalks';

// Declare global collection variables to be initialized after database connection
let usersCollection;
let postsCollection;
let commentsCollection;
let announcementCollection;
let tagCollection;
let paymentsCollection;
let cancellationRequestsCollection;

// ✅ Middleware: verifyJWT
// This middleware verifies the JWT token from the request header.
const verifyJWT = (req, res, next) => {
    // Get the authorization header
    const authHeader = req.headers.authorization;
    // If no authorization header, send 401 Unauthorized
    if (!authHeader) return res.status(401).send('Unauthorized');

    // Extract the token from the header (e.g., "Bearer YOUR_TOKEN")
    const token = authHeader.split(' ')[1];
    // Verify the JWT token using the secret key
    jwt.verify(token, process.env.JWT_SECRET_KEY, (err, decoded) => {
        // If verification fails, send 403 Forbidden
        if (err) return res.status(403).send('Forbidden');
        // Attach decoded user data (payload) to the request object
        req.user = decoded;
        // Proceed to the next middleware or route handler
        next();
    });
};

// ✅ Middleware: verifyAdmin
// This middleware checks if the authenticated user is an admin.
const verifyAdmin = async (req, res, next) => {
    // Find the user in the database using the email from the JWT token (req.user.email)
    const user = await usersCollection.findOne({ email: req.user.email });
    // If the user's role is not 'admin', send 403 Forbidden
    if (user?.role !== 'admin') {
        return res.status(403).send({ message: 'Forbidden: Admin only' });
    }
    // If the user is an admin, proceed to the next middleware or route handler
    next();
};

// Asynchronous function to connect to the database and set up all routes
async function run() {
    try {
        // Connect the client to the MongoDB server
        // await client.connect(); // This line is commented out, ensure client connection is handled elsewhere if not here.
        // Get the database object by its name
        const db = client.db(dbName);

        // Assign MongoDB collections to global variables for easy access
        usersCollection = db.collection('users');
        postsCollection = db.collection('posts');
        commentsCollection = db.collection('comments');
        announcementCollection = db.collection('announcements');
        tagCollection = db.collection('tags');
        paymentsCollection = db.collection('payments');
        cancellationRequestsCollection = db.collection('cancellationRequests'); // Initialize the new collection

        // Ensure all existing users have a default 'role' of 'user' if not already set
        // This is a one-time operation or runs on startup to clean up data.
        await usersCollection.updateMany(
            { role: { $exists: false } },
            { $set: { role: 'user' } }
        );

        // One-time operation: Convert all existing post tags to lowercase
        // This ensures consistency in tag data.
        await postsCollection.updateMany(
            {},
            [{ $set: { tag: { $toLower: "$tag" } } }]
        );

        // NEW One-time operation: Set default 'visibility' to 'public' for existing posts without a visibility field
        // This ensures older posts are visible in "All Posts" by default.
        await postsCollection.updateMany(
            { visibility: { $exists: false } }, // Find documents where 'visibility' field does not exist
            { $set: { visibility: 'public' } }   // Set 'visibility' to 'public'
        );

        // --- API Routes ---

        // PATCH: Update user profile (name + photo)
        // Protected by verifyJWT to ensure only authenticated users can update their profile.
        app.patch('/users/update-profile', verifyJWT, async (req, res) => {
            try {
                // Get user email from the decoded JWT token
                const email = req.user.email;
                // Extract name and photo from the request body
                const { name, photo } = req.body;

                // Validate required fields: email must be present, and at least name or photo must be provided
                if (!email || (!name && !photo)) {
                    return res.status(400).send({ message: 'Missing required fields' });
                }

                // Prepare an object with fields to update
                const updateFields = {};
                if (name) updateFields.name = name;
                if (photo) updateFields.photo = photo;

                // Update the user document in the database based on their email
                const result = await usersCollection.updateOne(
                    { email },
                    { $set: updateFields }
                );

                // If no user was found or no changes were made (modifiedCount is 0)
                if (result.modifiedCount === 0) {
                    return res.status(404).send({ message: 'User not found or nothing changed' });
                }

                // Send a success response with a message and the count of modified documents
                res.send({ message: 'Profile updated', modifiedCount: result.modifiedCount });
            } catch (error) {
                // Log the error and send a 500 Internal Server Error response
                console.error('Error updating profile:', error);
                res.status(500).send({ message: 'Internal server error' });
            }
        });

        // GET: Admin statistics (total users, total posts)
        // Protected by verifyJWT and verifyAdmin to ensure only authenticated admins can access.
        app.get('/admin/stats', verifyJWT, verifyAdmin, async (req, res) => {
            const userCount = await usersCollection.countDocuments(); // Count all users
            const postCount = await postsCollection.countDocuments(); // Count all posts
            res.send({ users: userCount, posts: postCount }); // Send counts as response
        });

        // PATCH: Make a user an admin
        // Protected by verifyJWT and verifyAdmin.
        app.patch('/users/admin/:id', verifyJWT, verifyAdmin, async (req, res) => {
            // Update the user's role to 'admin' using their MongoDB ObjectId
            const result = await usersCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { role: 'admin' } }
            );
            res.send(result); // Send the update result
        });

        // GET: Get user role by email
        // Public route, but could be protected if roles are sensitive.
        app.get('/users/:email/role', async (req, res) => {
            const email = req.params.email;
            const user = await usersCollection.findOne({ email: email }); // Find user by email
            if (user) {
                res.send({ role: user.role || 'user' }); // Send user's role or default to 'user'
            } else {
                res.status(404).send({ role: 'user' }); // If user not found, default to 'user' role
            }
        });

        // PATCH: Remove admin role from a user
        // Protected by verifyJWT and verifyAdmin.
        app.patch('/users/remove-admin/:id', verifyJWT, verifyAdmin, async (req, res) => {
            // Update the user's role to 'user' using their MongoDB ObjectId
            const result = await usersCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { role: 'user' } }
            );
            res.send(result); // Send the update result
        });

        // PATCH: Toggle user ban status (ban/unban)
        // Protected by verifyJWT and verifyAdmin.
        app.patch('/users/ban/:id', verifyJWT, verifyAdmin, async (req, res) => {
            const { banned } = req.body; // Get the boolean 'banned' status from request body

            // Validate 'banned' status
            if (typeof banned !== 'boolean') {
                return res.status(400).send({ error: 'Missing or invalid banned status' });
            }

            // Update the user's 'banned' status
            const result = await usersCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { banned } }
            );

            res.send(result); // Send the update result
        });

        // POST: Generate JWT token for a user upon login/registration
        // This route is public as it's part of the authentication flow.
        app.post('/jwt', (req, res) => {
            const user = req.body; // Get user data from request body
            // Sign a new JWT token with user data and a secret key, expiring in 7 days
            const token = jwt.sign(user, process.env.JWT_SECRET_KEY, {
                expiresIn: '7d',
            });
            res.send({ token }); // Send the generated token
        });

        // GET: Retrieve posts with optional tag filter, sorting, and pagination
        app.get('/posts', async (req, res) => {
            try {
                const { tag, sortBy, page, limit } = req.query; // Get filter, sort, and pagination parameters

                const query = { visibility: 'public' }; // Default: only public posts
                if (tag) {
                    query.tag = { $regex: new RegExp(`^${tag}$`, 'i') }; // Case-insensitive tag search
                }

                const pageNum = parseInt(page) || 1;
                const limitNum = parseInt(limit) || 5; // Default 5 posts per page for homepage
                const skip = (pageNum - 1) * limitNum;

                let postsToReturn;
                let totalPostsCount;

                // Define the base aggregation pipeline stages that apply to all requests
                let baseAggregationPipeline = [
                    { $match: query }, // Apply initial query (e.g., visibility, tag)
                    // Convert _id to string for consistent lookup if comments.postId is string
                    // This is crucial if comments.postId is stored as a string representation of ObjectId
                    {
                        $addFields: {
                            _idString: { $toString: "$_id" } // Convert ObjectId to string for lookup
                        }
                    },
                    {
                        $lookup: {
                            from: 'comments', // The name of your comments collection
                            localField: '_idString', // Now matching string with string
                            foreignField: 'postId', // Assuming postId in comments is also a string (ObjectId.toString())
                            as: 'postComments'
                        }
                    },
                    {
                        $addFields: {
                            // Calculate upVote and downVote from the 'votes' object
                            // Handle cases where 'votes' might be missing or not an object
                            upVote: { 
                                $size: {
                                    $filter: {
                                        input: { $cond: { if: "$votes", then: { $objectToArray: "$votes" }, else: [] } },
                                        as: "vote",
                                        cond: { $eq: ["$$vote.v", "up"] }
                                    }
                                }
                            },
                            downVote: { 
                                $size: {
                                    $filter: {
                                        input: { $cond: { if: "$votes", then: { $objectToArray: "$votes" }, else: [] } },
                                        as: "vote",
                                        cond: { $eq: ["$$vote.v", "down"] }
                                    }
                                }
                            },
                            // Calculate commentCount from the lookup result
                            commentCount: { $size: "$postComments" },
                            // Calculate voteDifference for popularity sorting
                            voteDifference: { $subtract: ["$upVote", "$downVote"] }
                        }
                    },
                    {
                        $project: {
                            postComments: 0, // Remove the temporary postComments array
                            _idString: 0 // Remove the temporary _idString field
                            // Keep other fields like _id, title, description, tag, authorName, etc.
                        }
                    }
                ];

                // Add sorting based on sortBy parameter
                if (sortBy === 'popularity') {
                    baseAggregationPipeline.push({ $sort: { voteDifference: -1 } });
                } else {
                    baseAggregationPipeline.push({ $sort: { createdAt: -1 } }); // Default to newest
                }

                // Get total count before applying skip and limit for pagination
                // Use countDocuments with the initial query for accurate total count
                totalPostsCount = await postsCollection.countDocuments(query);

                // Add pagination stages to the main pipeline
                baseAggregationPipeline.push({ $skip: skip });
                baseAggregationPipeline.push({ $limit: limitNum });

                postsToReturn = await postsCollection.aggregate(baseAggregationPipeline).toArray();
                
                res.json({ posts: postsToReturn, totalPosts: totalPostsCount });

            } catch (err) {
                console.error('Error fetching posts:', err);
                res.status(500).json({ error: err.message }); // Handle server errors
            }
        });

        // GET: Get counts of each tag used in posts
        app.get('/posts/tag-counts', async (req, res) => {
            try {
                // Aggregate posts to group by tag and count documents in each group
                const result = await postsCollection.aggregate([
                    { $group: { _id: '$tag', count: { $sum: 1 } } }
                ]).toArray();

                const counts = {};
                // Format results into a key-value pair object (tag: count)
                result.forEach(item => {
                    counts[item._id.toLowerCase()] = item.count;
                });

                res.json(counts); // Send tag counts as JSON
            } catch (err) {
                res.status(500).json({ error: err.message }); // Handle server errors
            }
        });

        // GET: Get posts by a specific user (identified by email or UID)
        app.get('/myposts/:identifier', async (req, res) => {
            const identifier = req.params.identifier; // Get identifier from URL parameters
            // Find posts where authorEmail or authorUID matches the identifier
            try {
                const result = await postsCollection.find({
                    $or: [
                        { authorEmail: identifier },
                        { authorUID: identifier }
                    ]
                }).sort({ createdAt: -1 }).toArray();
                res.send(result); // Send the found posts
            } catch (error) {
                console.error('Error fetching user posts:', error);
                res.status(500).send({ message: 'Failed to fetch your posts' });
            }
        });

        // POST: Create a new post
        app.post('/posts', async (req, res) => {
            // Extract post data from the request body.
            const { title, description, tag, authorName, authorEmail, authorUID, authorImage, role, visibility } = req.body;

            // Determine the author's identifier (email or UID).
            const identifier = authorEmail || authorUID;

            // Fetch the user's detailed information from the database to get their membership plan.
            const user = await usersCollection.findOne({
                $or: [
                    { email: identifier },
                    { uid: identifier } // Assuming 'uid' is used if 'authorUID' is present in the user object
                ]
            });

            // If the user is not found, send a 404 Not Found error.
            if (!user) {
                return res.status(404).send({ message: 'User not found.' });
            }

            // Get the user's current membership plan. Default to 'bronze' if not set.
            const userMembership = user.membership || 'bronze';
            // Get the user's role.
            const userRole = user.role || 'user';

            // Count the number of existing posts by the user.
            const userPostsCount = await postsCollection.countDocuments({
                $or: [
                    { authorEmail: identifier },
                    { authorUID: identifier }
                ]
            });

            // Determine the post limit based on the membership plan.
            let postLimit = Infinity; // Default to Infinity, which matches Platinum plan.

            switch (userMembership) {
                case 'bronze':
                    postLimit = 5; // Limit of 5 posts for Bronze plan.
                    break;
                case 'silver':
                    postLimit = 20; // Limit of 20 posts for Silver plan.
                    break;
                case 'gold':
                    postLimit = Infinity; // Unlimited posts for Gold plan.
                    break;
                case 'platinum':
                    postLimit = Infinity; // Unlimited posts for Platinum plan.
                    break;
                default:
                    postLimit = 5; // Default limit of 5 posts if no specific membership plan is found.
            }

            // Check if the user has reached their post limit.
            // If the user's post count exceeds the limit AND the limit is not Infinity, deny the post creation.
            if (userPostsCount >= postLimit && postLimit !== Infinity) {
                return res.status(403).send({ message: `You have reached your post limit of ${postLimit} for your ${userMembership.toUpperCase()} plan. Please upgrade your membership to post more.` });
            }

            // Construct the new post object
            const newPost = {
                title,
                description,
                tag,
                authorName,
                authorEmail,
                authorUID,
                authorImage,
                upVote: 0, // Default upVote count
                downVote: 0, // Default downVote count
                votes: {}, // Initialize votes object for upvote/downvote tracking by userId
                createdAt: new Date(), // Timestamp of post creation
                role, // User's role at the time of posting
                visibility: visibility || "public", // Set visibility (public by default)
            };

            // If all checks pass, insert the new post into the database.
            const result = await postsCollection.insertOne(newPost);
            // Send the insertion result as the response.
            res.send(result);
        });

        // PATCH: Update a post by ID (title, description, and visibility)
        app.patch('/posts/:id', async (req, res) => {
            // Get post ID from URL parameters.
            const { id } = req.params;
            // Get title, description, and visibility from request body.
            const { title, description, visibility } = req.body;

            // Validate if the ID is a valid MongoDB ObjectId.
            if (!ObjectId.isValid(id)) {
                return res.status(400).send({ message: 'Invalid Post ID format.' });
            }

            // Prepare an object with fields to update.
            const updateFields = {};
            if (title !== undefined) updateFields.title = title;
            if (description !== undefined) updateFields.description = description;
            if (visibility !== undefined) updateFields.visibility = visibility; // Add visibility update

            // If no fields are provided for update, return a bad request.
            if (Object.keys(updateFields).length === 0) {
                return res.status(400).send({ message: 'No fields provided for update.' });
            }

            try {
                // Update the post document in the database.
                const result = await postsCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: updateFields }
                );

                // Check if any post was matched and modified.
                if (result.matchedCount === 0) {
                    return res.status(404).send({ message: 'Post not found.' });
                }
                if (result.modifiedCount === 0) {
                    return res.status(200).send({ message: 'No changes detected for the post.' });
                }

                // Send a success response.
                res.send({ message: 'Post updated successfully.', modifiedCount: result.modifiedCount });
            } catch (error) {
                // Log the error and send a 500 Internal Server Error response.
                console.error('Error updating post:', error);
                res.status(500).send({ message: 'Failed to update post.' });
            }
        });


        // GET: Get a single post by its ID
        app.get('/posts/:id', async (req, res) => {
            try {
                const id = req.params.id;
                const userEmail = req.query.email; // optionally pass current user email via query param

                // Find a post by its MongoDB ObjectId
                const post = await postsCollection.findOne({ _id: new ObjectId(id) });

                if (!post) return res.status(404).send({ message: 'Post not found' });

                // If post is private and the requesting user is not the owner, deny access
                if (post.visibility === 'private' && post.authorEmail !== userEmail) {
                    return res.status(403).send({ message: 'Forbidden: This is a private post.' });
                }

                // Calculate upvote and downvote counts from the 'votes' object
                post.upVote = Object.values(post.votes || {}).filter(v => v === 'up').length;
                post.downVote = Object.values(post.votes || {}).filter(v => v === 'down').length;

                res.send(post); // Send the post data
            } catch (error) {
                console.error('Error fetching post:', error);
                res.status(500).send({ error: error.message }); // Handle server errors
            }
        });

        // PATCH: Vote on a post (upvote/downvote)
        app.patch('/posts/vote/:id', async (req, res) => {
            const { id } = req.params; // Post ID from URL parameters
            const { userId, voteType } = req.body; // User ID and vote type from request body

            // Validate vote data
            if (!userId || !['up', 'down'].includes(voteType)) {
                return res.status(400).send({ error: 'Invalid vote data' });
            }

            // Find the post by ID
            const post = await postsCollection.findOne({ _id: new ObjectId(id) });
            if (!post) return res.status(404).send({ error: 'Post not found' });

            const votes = post.votes || {}; // Get current votes or initialize empty object
            const currentVote = votes[userId]; // Get user's current vote

            // Toggle vote: if current vote is same as new vote, remove it; otherwise, set new vote
            if (currentVote === voteType) {
                delete votes[userId];
            } else {
                votes[userId] = voteType;
            }

            // Update the post with the new votes object
            await postsCollection.updateOne(
                { _id: new ObjectId(id) },
                { $set: { votes } }
            );

            // Recalculate upvote and downvote counts
            const upVoteCount = Object.values(votes).filter(v => v === 'up').length;
            const downVoteCount = Object.values(votes).filter(v => v === 'down').length;

            // Send updated vote counts and user's current vote
            res.send({
                upVote: upVoteCount,
                downVote: downVoteCount,
                userVote: votes[userId] || null,
            });
        });

        // GET: Retrieve all users
        // Protected by verifyJWT and verifyAdmin.
        app.get('/users', verifyJWT, verifyAdmin, async (req, res) => {
            const users = await usersCollection.find().toArray(); // Find all users
            res.send(users); // Send all users
        });

        // POST: Register a new user
        // This is the single route for user registration, setting default membership.
        app.post('/users', async (req, res) => {
            try {
                const user = req.body; // Get user data from request body
                if (!user.email) {
                    return res.status(400).send({ message: 'Email is required' });
                }

                // Check if user already exists with the given email
                const existingUser = await usersCollection.findOne({ email: user.email });
                if (existingUser) {
                    return res.status(409).send({ message: 'User already exists' });
                }

                // Set default properties for a new user
                user.role = 'user';
                user.banned = false;
                user.membership = 'bronze'; // Default membership set to 'bronze'
                user.membershipStatus = 'active'; // Default membership status

                const result = await usersCollection.insertOne(user); // Insert the new user
                res.status(201).send(result); // Send success response
            } catch (error) {
                console.error('POST /users error:', error);
                res.status(500).send({ message: 'Internal Server Error' });
            }
        });

        // GET: Get a user by email
        app.get('/users/:email', async (req, res) => {
            try {
                const email = req.params.email; // Get email from URL parameters
                const user = await usersCollection.findOne({ email }); // Find user by email
                if (!user) {
                    return res.status(404).send({ message: 'User not found' });
                }
                res.send(user); // Send user data (including membership, status, dates)
            } catch (error) {
                console.error(error);
                res.status(500).send({ message: 'Server error' });
            }
        });

        // POST: Add a new comment
        app.post('/comments', async (req, res) => {
            const comment = req.body; // Get comment data from request body
            if (!comment.postId || !comment.text) {
                return res.status(400).send({ error: 'Missing comment data' });
            }

            // Insert new comment with a creation timestamp
            const result = await commentsCollection.insertOne({
                ...comment,
                createdAt: new Date(),
            });
            // Retrieve the inserted comment to send back with its _id
            const insertedComment = await commentsCollection.findOne({ _id: result.insertedId });
            res.send(insertedComment);
        });

        // GET: Get total comment count
        // Protected by verifyJWT and verifyAdmin.
        app.get('/comments/count', verifyJWT, verifyAdmin, async (req, res) => {
            const count = await commentsCollection.countDocuments(); // Count all comments
            res.send({ count }); // Send the count
        });

        // DELETE: Delete a comment by ID
        app.delete('/comments/:id', async (req, res) => {
            try {
                const result = await commentsCollection.deleteOne({ _id: new ObjectId(req.params.id) }); // Delete by ID
                res.send(result); // Send the delete result
            } catch (err) {
                res.status(500).send({ error: err.message }); // Handle server errors
            }
        });

        // PATCH: Restore a reported comment (set reported to false and unset feedback)
        app.patch('/comments/restore/:id', async (req, res) => {
            const result = await commentsCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { reported: false }, $unset: { feedback: "", reportedAt: "" } } // Update fields
            );
            res.send(result); // Send the update result
        });

        // PATCH: Report a comment (set reported to true and add feedback)
        app.patch('/comments/report/:id', async (req, res) => {
            const result = await commentsCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { reported: true, feedback: req.body.feedback } } // Update fields
            );
            res.send(result); // Send the update result
        });

        // GET: Get comments for a specific post
        app.get('/comments/:postId', async (req, res) => {
            const comments = await commentsCollection
                .find({ postId: req.params.postId }) // Find comments by postId
                .sort({ createdAt: 1 }) // Sort by creation date (oldest first)
                .toArray();
            res.send(comments); // Send the comments
        });

        // GET: Get all reported comments
        app.get('/reported-comments', async (req, res) => {
            const reported = await commentsCollection.find({ reported: true }).toArray(); // Find all reported comments
            res.json(reported); // Send reported comments as JSON
        });

        // DELETE: Delete a post by ID
        app.delete('/posts/:id', async (req, res) => {
            const result = await postsCollection.deleteOne({ _id: new ObjectId(req.params.id) }); // Delete by ID
            res.send(result); // Send the delete result
        });

        // POST: Add a new tag
        // Protected by verifyJWT and verifyAdmin.
        app.post('/tags', verifyJWT, verifyAdmin, async (req, res) => {
            const { name, email, photo, adminName } = req.body; // Get tag and admin info
            if (!name || !email || !adminName) {
                return res.status(400).send({ error: 'Missing tag or admin info' });
            }

            // Check if tag already exists (case-insensitive)
            const existing = await tagCollection.findOne({ name: { $regex: new RegExp(`^${name}$`, 'i') } });
            if (existing) return res.status(409).send({ error: 'Tag already exists' });

            // Insert new tag with creation timestamp
            const result = await tagCollection.insertOne({
                name: name.toLowerCase(), // Store tag name in lowercase
                email,
                adminName,
                photo,
                createdAt: new Date()
            });

            res.send(result); // Send the insert result
        });

        // GET: Get all tags
        app.get('/tags', async (req, res) => {
            const tags = await tagCollection.find().sort({ name: 1 }).toArray(); // Find all tags, sort by name
            res.send(tags); // Send all tags
        });

        // DELETE: Delete a tag by ID
        // Protected by verifyJWT and verifyAdmin.
        app.delete('/tags/:id', verifyJWT, verifyAdmin, async (req, res) => {
            const result = await tagCollection.deleteOne({ _id: new ObjectId(req.params.id) }); // Delete by ID
            res.send(result); // Send the delete result
        });

        // PATCH: Edit a tag by ID
        // Protected by verifyJWT and verifyAdmin.
        app.patch('/tags/:id', verifyJWT, verifyAdmin, async (req, res) => {
            const { name } = req.body; // Get new tag name
            if (!name) return res.status(400).send({ error: 'Tag name required' });

            // Update tag name to lowercase
            const result = await tagCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { name: name.toLowerCase() } }
            );

            res.send(result); // Send the update result
        });

        // GET: Admin Overview Dashboard data
        // Protected by verifyJWT and verifyAdmin.
        app.get('/admin/overview', verifyJWT, verifyAdmin, async (req, res) => {
            try {
                // Fetch various counts and data concurrently using Promise.all
                const [
                    totalUsers,
                    totalPosts,
                    totalComments,
                    totalTags,
                    reportedComments,
                    memberships, // Counts users with 'member' role
                    totalPayments, // Counts all payment transactions
                    posts // Fetch all posts to calculate upvotes/downvotes
                ] = await Promise.all([
                    usersCollection.countDocuments(),
                    postsCollection.countDocuments(),
                    commentsCollection.countDocuments(),
                    tagCollection.countDocuments(),
                    commentsCollection.countDocuments({ reported: true }),
                    usersCollection.countDocuments({ role: 'member' }),
                    paymentsCollection.countDocuments(), // Get total count of payments
                    postsCollection.find({}, { projection: { votes: 1 } }).toArray() // Only fetch votes field
                ]);

                let totalUpvotes = 0;
                let totalDownvotes = 0;

                // Calculate total upvotes and downvotes from all posts
                for (const post of posts) {
                    const votes = post.votes || {};
                    totalUpvotes += Object.values(votes).filter((v) => v === 'up').length;
                    totalDownvotes += Object.values(votes).filter((v) => v === 'down').length;
                }

                // Send all overview data
                res.send({
                    totalUsers,
                    totalPosts,
                    totalComments,
                    totalTags,
                    reportedComments,
                    memberships, // Number of users with 'member' role
                    totalPayments, // Total count of all payment transactions
                    totalUpvotes,
                    totalDownvotes,
                });
            } catch (error) {
                console.error('Error in /admin/overview:', error);
                res.status(500).send({ error: 'Failed to fetch admin overview data' });
            }
        });

        // POST: Add a new announcement
        app.post('/announcements', async (req, res) => {
            try {
                const announcement = req.body; // Get announcement data
                const result = await announcementCollection.insertOne(announcement); // Insert announcement
                res.send(result); // Send result
            } catch (error) {
                console.error('POST announcement error:', error);
                res.status(500).send({ message: 'Failed to post announcement' });
            }
        });

        // GET: Get all announcements
        app.get('/announcements', async (req, res) => {
            try {
                const result = await announcementCollection.find().toArray(); // Find all announcements
                res.send(result); // Send results
            } catch (error) {
                console.error('GET announcement error:', error);
                res.status(500).send({ message: 'Failed to get announcements' });
            }
        });

        // DELETE: Delete an announcement by ID
        app.delete('/announcements/:id', async (req, res) => {
            const id = req.params.id; // Get ID from URL parameters

            if (!ObjectId.isValid(id)) { // Validate ID format
                return res.status(400).send({ message: 'Invalid ID format' });
            }

            try {
                const result = await announcementCollection.deleteOne({ _id: new ObjectId(id) }); // Delete by ID

                if (result.deletedCount === 1) { // Check if document was deleted
                    res.send({ deletedCount: 1, message: 'Announcement deleted successfully' });
                } else {
                    res.status(404).send({ message: 'Announcement not found' });
                }
            } catch (error) {
                console.error('Delete error:', error);
                res.status(500).send({ error: 'Failed to delete announcement' });
            }
        });

        // PATCH: Update an announcement by ID
        app.patch('/announcements/:id', async (req, res) => {
            const id = req.params.id; // Get ID from URL parameters
            const updateData = req.body; // Get update data from request body

            if (!ObjectId.isValid(id)) { // Validate ID format
                return res.status(400).send({ message: 'Invalid ID format' });
            }

            try {
                const result = await announcementCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: updateData } // Set new data
                );

                if (result.modifiedCount > 0) { // Check if document was modified
                    res.send({ modifiedCount: result.modifiedCount, message: 'Announcement updated successfully' });
                } else {
                    res.status(404).send({ message: 'Announcement not found or data is the same' });
                }
            } catch (error) {
                console.error('Update error:', error);
                res.status(500).send({ message: 'Failed to update announcement' });
            }
        });

        // POST: Create a payment intent with Stripe
        app.post('/create-payment-intent', async (req, res) => {
            const { amount, email, uid } = req.body; // Get amount, email, uid from request body

            // Validate amount and user info
            if (!amount || typeof amount !== 'number' || amount <= 0) {
                return res.status(400).json({ error: 'Invalid amount' });
            }
            if (!uid || !email) {
                return res.status(400).json({ error: 'User info missing' });
            }

            try {
                // Create a payment intent using Stripe API
                const paymentIntent = await stripe.paymentIntents.create({
                    amount,
                    currency: 'usd',
                    metadata: { email, uid }, // Attach metadata for tracking
                });

                res.json({ clientSecret: paymentIntent.client_secret }); // Send client secret to frontend
            } catch (error) {
                console.error('Error creating payment intent:', error);
                res.status(500).json({ error: error.message });
            }
        });

        // PATCH: Upgrade user membership
        // Protected by verifyJWT.
        app.patch('/users/upgrade-membership/:id', verifyJWT, async (req, res) => {
            const id = req.params.id; // User ID from URL parameters
            const membership = req.body.membership; // New membership plan from request body

            try {
                // Validate if the ID is a valid MongoDB ObjectId
                if (!ObjectId.isValid(id)) {
                    return res.status(400).json({ message: "Invalid User ID format" });
                }

                const now = new Date();
                const expiryDate = new Date(now);
                // Set expiry date to 1 month from now for simplicity. Adjust as needed.
                expiryDate.setMonth(expiryDate.getMonth() + 1);

                const updateFields = {
                    membership: membership,
                    upgradeDate: now, // Store the upgrade date
                    membershipExpiryDate: expiryDate, // Store the expiry date
                    membershipStatus: 'active' // Set status to active upon successful upgrade
                };

                // Update the user's membership in the database
                const result = await usersCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: updateFields }
                );

                // Check if any user was matched and updated
                if (result.matchedCount === 0) {
                    return res.status(404).json({ message: "User not found or membership already updated" });
                }

                res.send({ message: "Membership updated" }); // Send success message
            } catch (err) {
                console.error('Error upgrading membership:', err);
                res.status(500).json({ error: "Failed to update membership" });
            }
        });

        // POST: Log payment history
        // Protected by verifyJWT.
        app.post('/payments', verifyJWT, async (req, res) => {
            const { email, uid, plan, amount, transactionId, paymentDate } = req.body; // Get payment details
            try {
                // Insert payment record into payments collection
                const result = await paymentsCollection.insertOne({
                    email,
                    uid,
                    plan,
                    amount,
                    transactionId,
                    paymentDate,
                    createdAt: new Date(), // Add server-side timestamp for record creation
                });
                res.send(result); // Send insert result
            } catch (err) {
                console.error('Error logging payment:', err);
                res.status(500).send({ error: 'Failed to log payment' });
            }
        });

        // GET: Get payment history for a specific user
        // Protected by verifyJWT to ensure users can only view their own history.
        app.get('/payments/history/:email', verifyJWT, async (req, res) => {
            try {
                const userEmail = req.params.email; // Get email from URL parameters
                // Ensure the authenticated user (from JWT) is requesting their own history
                if (req.user.email !== userEmail) {
                    return res.status(403).send({ message: 'Forbidden: You can only view your own payment history.' });
                }

                // Find all payment records for the given email, sorted by paymentDate descending
                const payments = await paymentsCollection.find({ email: userEmail })
                    .sort({ paymentDate: -1 })
                    .toArray();
                res.send(payments); // Send payment history
            } catch (error) {
                console.error('Error fetching payment history:', error);
                res.status(500).send({ message: 'Failed to fetch payment history.' });
            }
        });

        // NEW ROUTE: GET /admin/all-payments - Admin gets all payment history with filters
        app.get('/admin/all-payments', verifyJWT, verifyAdmin, async (req, res) => {
            try {
                const { search, plan, fromDate, toDate } = req.query; // Get filter parameters

                const query = {};

                // Add search filter (case-insensitive regex for email, transactionId, plan)
                if (search) {
                    const searchRegex = new RegExp(search, 'i');
                    query.$or = [
                        { email: searchRegex },
                        { transactionId: searchRegex },
                        { plan: searchRegex }
                    ];
                }

                // Add plan filter
                if (plan) {
                    query.plan = plan;
                }

                // Add date range filter
                if (fromDate || toDate) {
                    query.paymentDate = {};
                    if (fromDate) {
                        query.paymentDate.$gte = new Date(fromDate);
                    }
                    if (toDate) {
                        // To include the whole day, set to end of the day
                        const endDate = new Date(toDate);
                        endDate.setHours(23, 59, 59, 999);
                        query.paymentDate.$lte = endDate;
                    }
                }

                // Find all payment records based on query, sorted by paymentDate descending
                const allPayments = await paymentsCollection.find(query)
                    .sort({ paymentDate: -1 })
                    .toArray();
                res.send(allPayments); // Send all payment records
            } catch (error) {
                console.error('Error fetching all payments history for admin:', error);
                res.status(500).send({ message: 'Failed to fetch all payments history.' });
            }
        });


        // --- Membership Cancellation Routes ---

        // POST: User requests membership cancellation
        // Protected by verifyJWT.
        app.post('/membership/cancel-request', verifyJWT, async (req, res) => {
            const { userId, userEmail, currentMembershipPlan, reason } = req.body; // Get request details

            // Basic validation for required fields
            if (!userId || !userEmail || !currentMembershipPlan) {
                return res.status(400).send({ message: 'Missing required fields for cancellation request.' });
            }

            // Ensure the requesting user (from JWT) matches the user in the request body
            if (req.user.email !== userEmail) {
                return res.status(403).send({ message: 'Forbidden: You can only request cancellation for your own account.' });
            }

            try {
                // Check if there's an existing pending request for this user to prevent duplicates
                const existingRequest = await cancellationRequestsCollection.findOne({
                    userId: userId,
                    status: 'pending'
                });

                if (existingRequest) {
                    return res.status(409).send({ message: 'A pending cancellation request already exists for this user.' });
                }

                // Create a new cancellation request document
                const result = await cancellationRequestsCollection.insertOne({
                    userId,
                    userEmail,
                    currentMembershipPlan,
                    reason: reason || 'No reason provided', // Use provided reason or default
                    requestDate: new Date(), // Timestamp of the request
                    status: 'pending', // Initial status is pending admin review
                    adminNotes: '', // Field for admin notes
                    refundAmount: 0, // Field for refund amount
                    processedBy: null, // Admin who processed the request
                    processedDate: null, // Date when the request was processed
                });

                // Update user's membership status to 'pending_cancellation' in usersCollection
                // This can be used by frontend to show pending status and disable further upgrades.
                await usersCollection.updateOne(
                    { _id: new ObjectId(userId) },
                    { $set: { membershipStatus: 'pending_cancellation' } }
                );

                res.status(201).send({ message: 'Cancellation request submitted successfully.', insertedId: result.insertedId });
            } catch (error) {
                console.error('Error submitting cancellation request:', error);
                res.status(500).send({ message: 'Failed to submit cancellation request.' });
            }
        });

        // GET: Admin gets all cancellation requests with filters
        // Protected by verifyJWT and verifyAdmin.
        app.get('/admin/cancellation-requests', verifyJWT, verifyAdmin, async (req, res) => {
            try {
                const { status, sortOrder } = req.query; // Get filter and sort parameters

                const query = {};
                // Add status filter
                if (status && status !== 'all') {
                    query.status = status;
                }

                const sort = {};
                // Add sort order for requestDate
                if (sortOrder === 'asc') {
                    sort.requestDate = 1; // Ascending
                } else {
                    sort.requestDate = -1; // Descending (default)
                }

                // Find all cancellation requests based on query, sorted by requestDate
                const requests = await cancellationRequestsCollection.find(query)
                    .sort(sort)
                    .toArray();
                res.send(requests); // Send requests
            } catch (error) {
                console.error('Error fetching cancellation requests:', error);
                res.status(500).send({ message: 'Failed to fetch cancellation requests.' });
            }
        });

        // PATCH: Admin processes a cancellation request (refund/deny)
        // Protected by verifyJWT and verifyAdmin.
        app.patch('/admin/cancellation-requests/:id', verifyJWT, verifyAdmin, async (req, res) => {
            const requestId = req.params.id; // Request ID from URL parameters
            const { status, adminNotes, refundAmount } = req.body; // New status, notes, and refund amount

            // Validate request ID format
            if (!ObjectId.isValid(requestId)) {
                return res.status(400).send({ message: 'Invalid Request ID format.' });
            }

            // Validate status: must be 'refunded' or 'denied'
            if (!['refunded', 'denied'].includes(status)) {
                return res.status(400).send({ message: 'Invalid status provided. Must be "refunded" or "denied".' });
            }

            try {
                const updateFields = {
                    status,
                    adminNotes: adminNotes || '', // Use provided notes or empty string
                    processedBy: req.user.email, // Store the email of the admin who processed it
                    processedDate: new Date(), // Timestamp of processing
                };

                // If status is 'refunded', validate and set refund amount
                if (status === 'refunded' && typeof refundAmount === 'number' && refundAmount >= 0) {
                    updateFields.refundAmount = refundAmount;
                } else if (status === 'refunded' && (typeof refundAmount !== 'number' || refundAmount < 0)) {
                    return res.status(400).send({ message: 'Refund amount is required and must be a non-negative number for refunded status.' });
                }

                // Update the cancellation request document
                const result = await cancellationRequestsCollection.updateOne(
                    { _id: new ObjectId(requestId) },
                    { $set: updateFields }
                );

                if (result.matchedCount === 0) {
                    return res.status(404).send({ message: 'Cancellation request not found.' });
                }

                // If the request is 'refunded', downgrade the user's membership and update status
                if (status === 'refunded') {
                    const cancellationRequest = await cancellationRequestsCollection.findOne({ _id: new ObjectId(requestId) });
                    if (cancellationRequest && cancellationRequest.userId) {
                        await usersCollection.updateOne(
                            { _id: new ObjectId(cancellationRequest.userId) },
                            { $set: { membership: 'bronze', membershipStatus: 'cancelled', membershipExpiryDate: new Date() } } // Revert to bronze, set status to cancelled, update expiry
                        );
                    }
                } else if (status === 'denied') {
                    // If denied, remove the pending_cancellation status from the user if it was set
                    const cancellationRequest = await cancellationRequestsCollection.findOne({ _id: new ObjectId(requestId) });
                    if (cancellationRequest && cancellationRequest.userId) {
                        await usersCollection.updateOne(
                            { _id: new ObjectId(cancellationRequest.userId) },
                            { $unset: { membershipStatus: "" } } // Remove the pending status
                        );
                    }
                }

                res.send({ message: 'Cancellation request processed successfully.', modifiedCount: result.modifiedCount });
            } catch (error) {
                console.error('Error processing cancellation request:', error);
                res.status(500).send({ message: 'Failed to process cancellation request.' });
            }
        });

        // DELETE: Admin deletes a cancellation request
        // Protected by verifyJWT and verifyAdmin.
        app.delete('/admin/cancellation-requests/:id', verifyJWT, verifyAdmin, async (req, res) => {
            const requestId = req.params.id; // Request ID from URL parameters

            if (!ObjectId.isValid(requestId)) { // Validate ID format
                return res.status(400).send({ message: 'Invalid Request ID format.' });
            }

            try {
                const result = await cancellationRequestsCollection.deleteOne({ _id: new ObjectId(requestId) }); // Delete by ID

                if (result.deletedCount === 1) { // Check if document was deleted
                    res.send({ message: 'Cancellation request deleted successfully.' });
                } else {
                    res.status(404).send({ message: 'Cancellation request not found.' });
                }
            } catch (error) {
                console.error('Error deleting cancellation request:', error);
                res.status(500).send({ message: 'Failed to delete cancellation request.' });
            }
        });

        // Base route for API status check
        app.get('/', (req, res) => {
            res.send('DevTalks API is running');
        });

        // Start the Express server on the specified port
        app.listen(port, () => {
            console.log(`DevTalks server running on port ${port}`);
        });
    } catch (err) {
        // Log any errors that occur during database connection or server startup
        console.error('❌ Server Error:', err);
    }
}

// Execute the main `run` function and catch any unhandled promise rejections
run().catch(console.dir);