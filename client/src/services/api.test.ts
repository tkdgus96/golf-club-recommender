
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getRecommendations } from './api';
import axios from 'axios';

vi.mock('axios');

describe('API Service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const mockApi = {
      get: vi.fn(),
      post: vi.fn(),
    };
    (axios.create as any).mockReturnValue(mockApi);
  });

  it('should send correct POST body for getRecommendations', async () => {
    const mockAnswers = {
      focusArea: 'driver',
      problem: 'slice',
      skillLevel: 'intermediate',
      swingSpeed: 'moderate',
      budgetMin: 0,
      budgetMax: 1000,
      playingFrequency: 'weekly',
      height: 'medium',
      strength: 'average',
      improvementGoals: []
    };

    const mockResponse = {
      data: {
        driver: { club: { name: 'Test Driver' }, score: 90 },
        totalPrice: 599
      }
    };

    // Get the mock instance
    const api = axios.create();
    (api.post as any).mockResolvedValue(mockResponse);

    const result = await getRecommendations(mockAnswers);

    expect(api.post).toHaveBeenCalledWith('/recommendations', mockAnswers);
    expect(result).toEqual(mockResponse.data);
  });
});
