const fs = require('fs');

// Read the background script
const backgroundCode = fs.readFileSync('background.js', 'utf8');

// Create a mock environment
const mockEnv = `
  const chrome = {
    runtime: {
      onMessage: { addListener: () => {} },
      id: 'test-id'
    },
    storage: {
      sync: { get: async () => ({ apiKey: 'test-key' }) },
      local: { 
        get: (k, cb) => cb({}),
        set: (o, cb) => cb(),
        remove: (k, cb) => cb(),
        clear: (cb) => cb()
      }
    }
  };
  
  // Mock fetch
  global.fetch = async (url, options) => {
    if (url.includes('generateContent')) {
      return {
        ok: true,
        json: async () => ({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  summary: ["Test bullet"],
                  key_insights: ["Insight"],
                  reading_time: "5 min",
                  word_count: 100,
                  topic: "Testing",
                  key_phrases: ["exact phrase"]
                })
              }]
            }
          }]
        })
      };
    }
    return { ok: true };
  };
`;

// Evaluate the background code in this context
const scriptToRun = mockEnv + '\n' + backgroundCode + '\n' + `
  async function runTests() {
    console.log("Running tests...");
    try {
      const result = await handleSummarize({ url: 'https://example.com', content: 'This is a long enough content piece for testing purposes, hopefully at least 50 chars. '.repeat(10), title: 'Test' });
      console.log("handleSummarize successful:", result);
      
      const parsed = parseAiResponse('{"summary":["test"],"key_insights":[],"reading_time":"1 min","word_count":10,"topic":"test","key_phrases":[]}');
      console.log("parseAiResponse successful:", parsed);
      
      console.log("ALL TESTS PASSED!");
    } catch (e) {
      console.error("Test failed:", e);
      process.exit(1);
    }
  }
  runTests();
`;

fs.writeFileSync('run_test.js', scriptToRun);
console.log("Test script generated.");
