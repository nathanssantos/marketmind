#!/usr/bin/env node

const BASE_URL = 'http://localhost:3001';

const testEndpoint = async (name, url, options = {}) => {
    try {
        const response = await fetch(url, {
            ...options,
            headers: {
                'Content-Type': 'application/json',
                ...options.headers,
            },
        });

        const data = await response.json();

        if (response.ok) {
            console.log(`✅ ${name}`);
            return { success: true, data };
        } else {
            console.log(`❌ ${name}: ${data.error?.message || 'Unknown error'}`);
            return { success: false, error: data };
        }
    } catch (error) {
        console.log(`❌ ${name}: ${error.message}`);
        return { success: false, error };
    }
};

const testTRPCQuery = async (name, procedure) => {
    const url = `${BASE_URL}/trpc/${procedure}`;
    return testEndpoint(name, url);
};

const testTRPCMutation = async (name, procedure, input) => {
    const url = `${BASE_URL}/trpc/${procedure}`;
    return testEndpoint(name, url, {
        method: 'POST',
        body: JSON.stringify(input),
    });
};

const runTests = async () => {
    console.log('🧪 Testing Backend Integration\n');
    console.log('='.repeat(50));

    console.log('\n📋 Health Endpoints:');
    await testTRPCQuery('health.check', 'health.check');
    await testTRPCQuery('health.ping (no message)', 'health.ping');

    console.log('\n🔐 Auth Endpoints:');

    const testEmail = `test-${Date.now()}@example.com`;
    const testPassword = 'Test123!@#';

    const registerResult = await testTRPCMutation('auth.register', 'auth.register', {
        email: testEmail,
        password: testPassword,
        name: 'Test User',
    });

    const sessionCookie = null;
    if (registerResult.success) {
        console.log('  ℹ️  User registered successfully');
    }

    await testTRPCMutation('auth.register (duplicate email)', 'auth.register', {
        email: testEmail,
        password: testPassword,
    });

    const loginResult = await testTRPCMutation('auth.login', 'auth.login', {
        email: testEmail,
        password: testPassword,
    });

    await testTRPCMutation('auth.login (wrong password)', 'auth.login', {
        email: testEmail,
        password: 'WrongPassword123',
    });

    await testTRPCQuery('auth.me (unauthenticated)', 'auth.me');

    console.log('\n💼 Wallet Endpoints:');
    await testTRPCQuery('wallet.list (unauthenticated)', 'wallet.list');

    console.log('\n📊 Trading Endpoints:');
    await testTRPCQuery('trading.getOrders (unauthenticated)', 'trading.getOrders');
    await testTRPCQuery('trading.getPositions (unauthenticated)', 'trading.getPositions');

    console.log(`\n${  '='.repeat(50)}`);
    console.log('✨ Integration tests completed!\n');
    console.log('Note: Authenticated endpoints require valid session cookies.');
    console.log('Use Postman or similar tool to test with authentication.\n');
};

runTests().catch(console.error);
